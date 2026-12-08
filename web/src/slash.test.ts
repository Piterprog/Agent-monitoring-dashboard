import { describe, it, expect } from 'vitest';
import { slashItems, slashMatch } from './slash';

describe('slashItems', () => {
  it('before Claude Code reported its list: the built-in commands and your skills', () => {
    const items = slashItems([], ['superpowers:brainstorming']);
    expect(items.find(i => i.name === 'compact')).toMatchObject({ kind: 'command', desc: expect.stringMatching(/context/i) });
    expect(items.find(i => i.name === 'superpowers:brainstorming')).toMatchObject({ kind: 'skill' });
  });
  it("once it did: only what Claude Code says it has (plus /clear, /export, /fork, done by the dashboard), with the known descriptions", () => {
    const items = slashItems(['compact', 'my-cmd', 'design:design-critique'], ['other:skill']);
    expect(items.map(i => [i.name, i.kind])).toEqual([['compact', 'command'], ['clear', 'command'], ['export', 'command'], ['fork', 'command'], ['my-cmd', 'command'], ['design:design-critique', 'skill']]);
    expect(items[0].desc).toMatch(/context/i);
  });
});

describe('slashItems: descriptions', () => {
  it("a skill shows its own description (the first sentence), not just 'Skill'", () => {
    const items = slashItems([], ['dataviz'], { dataviz: 'Use this skill whenever you make a chart. It covers colors too.' });
    expect(items.find(i => i.name === 'dataviz')!.desc).toBe('Use this skill whenever you make a chart.');
  });
});

describe('slashMatch: a first letter narrows it, like Claude Code', () => {
  const items = slashItems([], ['design:design-critique', 'superpowers:brainstorming', 'code-review', 'simplify']);
  it('one letter: only names (or a part of a name) that start with it', () => {
    const m = slashMatch('/s', items)!.map(i => i.name);
    expect(m).toEqual(expect.arrayContaining(['security-review', 'simplify']));
    expect(m).not.toContain('compact');
    expect(m).not.toContain('context');
    expect(m.every(n => n.startsWith('s') || n.split(':').pop()!.startsWith('s'))).toBe(true);
  });
  it('the name itself starting with it comes before a part of a name', () => {
    expect(slashMatch('/b', items)!.map(i => i.name)).toEqual(['superpowers:brainstorming']);
    expect(slashMatch('/r', items)!.map(i => i.name)).toEqual(['rename', 'recap']);
  });
  it('only commands that run in a chat: no terminal-only or unknown ones', () => {
    const names = slashItems([], []).map(i => i.name);
    for (const n of ['review', 'pr-comments', 'release-notes', 'todos', 'doctor']) expect(names).not.toContain(n);
    expect(names).toEqual(expect.arrayContaining(['compact', 'context', 'usage', 'model']));
  });
  it('from three letters a name that only contains it matches too', () => {
    expect(slashMatch('/sto', items)!.map(i => i.name)).toEqual(['superpowers:brainstorming']);
    expect(slashMatch('/crit', items)!.map(i => i.name)).toEqual(['design:design-critique']);
  });
});

describe('slashMatch: no noise', () => {
  const items = slashItems([], ['atlassian:atlassian-mcp-code-search', 'atlassian:teamwork-graph-context', 'anthropic-skills:computer-use']);
  it("a word inside a skill's name (after -) does not match; the skill's own name (after :) does", () => {
    const m = slashMatch('/co', items)!.map(i => i.name);
    expect(m).toContain('anthropic-skills:computer-use');
    expect(m).not.toContain('atlassian:atlassian-mcp-code-search');
  });
  it('a name that only contains the letters shows only when nothing starts with them', () => {
    expect(slashMatch('/context', items)!.map(i => i.name)).toEqual(['context']);
    expect(slashMatch('/graph', items)!.map(i => i.name)).toEqual(['atlassian:teamwork-graph-context']);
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

describe('slash list order and wording', () => {
  it("Claude Code's own commands first (in a useful order), then skills by name; no filler text", () => {
    const items = slashItems(['deep-research', 'superpowers:brainstorming', 'context', 'compact', 'a-skill'], ['deep-research', 'a-skill']);
    expect(items.map(i => i.name)).toEqual(['compact', 'context', 'clear', 'export', 'fork', 'a-skill', 'superpowers:brainstorming', 'deep-research']);
    expect(items.find(i => i.name === 'deep-research')!.desc).toBe('');
  });
  it('a match keeps the groups: commands, then skills', () => {
    const items = slashItems(['compact', 'design:color', 'context'], []);
    expect(slashMatch('/co', items)!.map(i => i.name)).toEqual(['compact', 'context', 'design:color']);
  });
});

describe('slash list: what is a command', () => {
  it("a name Claude Code reports that is not one of your skills is a command (/config), after the known ones", () => {
    const items = slashItems(['config', 'compact', 'dataviz', 'x:y'], ['dataviz', 'x:y']);
    expect(items.map(i => [i.name, i.kind])).toEqual([['compact', 'command'], ['clear', 'command'], ['export', 'command'], ['fork', 'command'], ['config', 'command'], ['dataviz', 'skill'], ['x:y', 'skill']]);
  });
});

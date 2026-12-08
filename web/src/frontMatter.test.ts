import { describe, it, expect } from 'vitest';
import { splitDoc, fieldOf, withField, withBody, simpleFields } from './frontMatter';

const doc = '---\nname: reviewer\ndescription: "Reviews: diffs"\ncolor: blue\n---\nYou review code.\n';

describe('front matter of agents, skills, commands and styles', () => {
  it('reads simple fields (quotes taken off) and the body', () => {
    expect(fieldOf(doc, 'name')).toBe('reviewer');
    expect(fieldOf(doc, 'description')).toBe('Reviews: diffs');
    expect(fieldOf(doc, 'tools')).toBeUndefined();
    expect(splitDoc(doc).body).toBe('You review code.\n');
    expect(splitDoc('no front matter').fm).toBeNull();
  });
  it('sets, adds and removes a field, keeping the other lines in place; quotes a value YAML would misread', () => {
    expect(withField(doc, 'name', 'checker')).toBe(doc.replace('name: reviewer', 'name: checker'));
    expect(withField(doc, 'tools', 'Read, Grep')).toBe('---\nname: reviewer\ndescription: "Reviews: diffs"\ncolor: blue\ntools: Read, Grep\n---\nYou review code.\n');
    expect(withField(doc, 'color', '')).toBe('---\nname: reviewer\ndescription: "Reviews: diffs"\n---\nYou review code.\n');
    expect(fieldOf(withField(doc, 'description', 'Use it: always #1'), 'description')).toBe('Use it: always #1');
    expect(withField(doc, 'description', 'a: b')).toContain('description: "a: b"');
    expect(withField('Body only\n', 'description', 'x')).toBe('---\ndescription: x\n---\nBody only\n');
    expect(withField('---\ndescription: x\n---\nB\n', 'description', '')).toBe('B\n');
  });
  it('typing a value letter by letter keeps its spaces', () => {
    let t = doc;
    for (const v of ['W', 'Wr', 'Wr ', 'Wr m', 'Wr my']) t = withField(t, 'description', v);
    expect(fieldOf(t, 'description')).toBe('Wr my');
    expect(fieldOf(withField(doc, 'description', 'Wr '), 'description')).toBe('Wr ');
  });
  it('replaces the body only', () => {
    expect(withBody(doc, 'New\n')).toBe('---\nname: reviewer\ndescription: "Reviews: diffs"\ncolor: blue\n---\nNew\n');
    expect(withBody('Old', 'New')).toBe('New');
  });
  it('a field written as a YAML block or list can only be edited as text', () => {
    expect(simpleFields(doc, ['name', 'description'])).toBe(true);
    expect(simpleFields('---\ndescription: |\n  long\n  text\nname: x\n---\n', ['name', 'description'])).toBe(false);
    expect(simpleFields('---\ntools:\n  - Read\n---\n', ['tools'])).toBe(false);
    expect(simpleFields('---\ntools: [Read, Grep]\n---\n', ['tools'])).toBe(false);
    expect(simpleFields('---\nbroken\n', ['name'])).toBe(false);
    // Claude Code's own examples write argument-hint: [message] — a hint, not a list
    expect(simpleFields('---\nargument-hint: [issue-number]\n---\n', ['argument-hint'])).toBe(true);
    expect(fieldOf('---\nargument-hint: [issue-number]\n---\n', 'argument-hint')).toBe('[issue-number]');
  });
});

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('forms and tables read as what they are (design review)', () => {
  it('a field switched off looks switched off (the day summary time under an off toggle looked active)', () => {
    expect(css).toMatch(/\.setwin \.srow input:disabled\{[^}]*opacity:\.5[^}]*cursor:not-allowed/);
  });
  it('the Sessions table headers stay on one line ("Last active", "Sub-agents" wrapped and doubled the row)', () => {
    expect(css).toMatch(/\.htbl th\{[^}]*white-space:nowrap/);
  });
  it('times in the Sessions table use tabular sans digits, not monospace words', () => {
    expect(css).toMatch(/\.htbl td\.tnum\{[^}]*font-variant-numeric:tabular-nums/);
  });
});

describe('tables inside edge-to-edge cards line up with the card title', () => {
  it('the first and last columns get the card padding (16px), like the title', () => {
    expect(css).toMatch(/\.card\.flush \.tbl :is\(th,td\):first-child\{padding-left:16px\}/);
    expect(css).toMatch(/\.card\.flush \.tbl :is\(th,td\):last-child\{padding-right:16px\}/);
  });
});

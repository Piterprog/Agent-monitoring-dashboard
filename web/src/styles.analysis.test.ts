import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles/analysis.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** specificity (ids, classes, types) of a simple selector, enough for these rules */
const spec = (sel: string) => [0, (sel.match(/[.:[]/g) ?? []).length, (sel.replace(/[.:[][^ >+~]*/g, '').match(/[a-z]+/gi) ?? []).length];
const beats = (a: number[], b: number[]) => a[1] !== b[1] ? a[1] > b[1] : a[2] >= b[2];

describe('Analysis colours keep their meaning', () => {
  it('the Opus bar in "Opus work, by agent" is Opus purple: its rule beats the generic blue bar fill', () => {
    const generic = spec('.abar .b>div');
    const opus = [...css.matchAll(/([^{}]+)\{[^}]*background:var\(--m-opus\)/g)].flatMap(m => m[1].split(',').map(s => s.trim())).filter(s => s.includes('.fopus') && !s.includes('.light'));
    expect(opus.length).toBeGreaterThan(0);
    expect(opus.some(s => beats(spec(s), generic))).toBe(true);
  });
});

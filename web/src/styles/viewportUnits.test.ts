import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const dir = __dirname;
const files = [path.join(dir, '..', 'styles.css'), ...fs.readdirSync(dir).filter(f => f.endsWith('.css')).map(f => path.join(dir, f))];

describe('viewport units under the page zoom', () => {
  it('no raw vh / vw: html is zoomed 1.1, so 100vh is 10% taller than the window; use var(--vh) / var(--vw)', () => {
    const raw: string[] = [];
    for (const f of files) {
      const css = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/[^\n]*\b\d+(?:\.\d+)?v[hw]\b[^\n]*/g)) if (!/--v[hw]:/.test(m[0])) raw.push(`${path.basename(f)}: ${m[0].trim().slice(0, 80)}`);
    }
    expect(raw).toEqual([]);
  });
});

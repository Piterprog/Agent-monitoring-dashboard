import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(__dirname, 'styles');
const files = ['styles.css', ...fs.readdirSync(dir).filter(f => f.endsWith('.css')).map(f => `styles/${f}`)];
const all = files.map(f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');

describe('CSS variables', () => {
  it('every var(--x) the stylesheets read without a fallback is defined somewhere (--fg / --acc / --warn were not)', () => {
    const defined = new Set([...all.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
    const used = new Set([...all.matchAll(/var\((--[\w-]+)\s*\)/g)].map(m => m[1]));
    const missing = [...used].filter(v => !defined.has(v));
    expect(missing).toEqual([]);
    for (const v of ['--fg', '--acc', '--warn']) expect(all).not.toMatch(new RegExp(`var\\(${v}[,)]`));
  });
});

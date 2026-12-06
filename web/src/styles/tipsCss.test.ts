import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const classes = (css: string) => new Set([...strip(css).matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => m[1]!));
/** The class each selector starts from: a rule `.x …{}` styles every `.x` in the app. */
function roots(css: string) {
  const out = new Set<string>();
  for (const m of strip(css).matchAll(/(?:^|})\s*([^{}@]+)\{/g)) for (const sel of m[1]!.split(',')) {
    const r = /^\s*\.([\w-]+)/.exec(sel);
    if (r) out.add(r[1]!);
  }
  return out;
}

describe('tips.css', () => {
  it('starts no selector from a class the rest of the app styles (a bare .skill once padded the skill chips on every session card)', () => {
    const others = new Set<string>();
    const files = [path.join(dir, '..', 'styles.css'), ...fs.readdirSync(dir).filter(f => f.endsWith('.css') && f !== 'tips.css').map(f => path.join(dir, f))];
    for (const f of files) for (const c of classes(fs.readFileSync(f, 'utf8'))) others.add(c);
    expect([...roots(fs.readFileSync(path.join(dir, 'tips.css'), 'utf8'))].filter(c => others.has(c)).sort()).toEqual([]);
  });
  it('the Tips page uses the whole width like Usage (no max-width leaving an empty strip on the right)', () => {
    const css = strip(fs.readFileSync(path.join(dir, 'tips.css'), 'utf8'));
    expect(/\.tipsview\{[^}]*max-width/.test(css)).toBe(false);
  });
});

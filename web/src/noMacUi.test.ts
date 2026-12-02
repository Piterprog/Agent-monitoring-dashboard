import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/** Agent Monitor is a Linux product: nothing the UI shows names a Mac, macOS, Safari or a Mac-only key. */
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
});

describe('no Mac in the UI', () => {
  it('no ⌘ key, and no Mac / macOS / Safari / Homebrew / /etc/resolver in shown text', () => {
    const hits: string[] = [];
    for (const f of files(path.join(__dirname))) {
      const src = fs.readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'); // comments are not shown
      for (const m of src.matchAll(/⌘|\bmacOS\b|\bMac\b|\bSafari\b|\bbrew install\b|\/etc\/resolver\b/g)) hits.push(`${path.relative(__dirname, f)}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });
});

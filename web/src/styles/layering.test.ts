import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const z = (re: RegExp) => Math.max(...[...css.matchAll(re)].map(m => Number(m[1])));

describe('layers', () => {
  it("the header (and the bell's panel in it) sits above the side panel, below dialogs and chat windows", () => {
    const header = z(/header\{position:relative;z-index:(\d+)\}/g);
    const drawer = z(/\.drawer\{z-index:(\d+)!important\}/g);
    expect(header).toBeGreaterThan(drawer);
    expect(header).toBeLessThan(20);
  });
});

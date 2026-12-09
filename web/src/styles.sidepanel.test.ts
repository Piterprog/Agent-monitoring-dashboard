import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles/sidepanel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('the side panel menu', () => {
  it('a preview ends in "…", never mid-letter (bare text in a flex box ignores text-overflow)', () => {
    const rule = /\.sp-rl small\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/display:block/);
    expect(rule).toMatch(/text-overflow:ellipsis/);
    expect(css).toMatch(/\.sp-mini\{[^}]*display:inline-block[^}]*vertical-align:middle/);
  });
});

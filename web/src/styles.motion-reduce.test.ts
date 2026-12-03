import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');

describe('reduced motion', () => {
  it('the global rule also stops repeats: an infinite animation cut to 0.01ms would flicker, not stand still', () => {
    const rule = /@media \(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{([^}]*)\}\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('animation-duration:.01ms!important');
    expect(rule).toContain('animation-iteration-count:1!important');
    expect(rule).toContain('transition-duration:.01ms!important');
  });
});

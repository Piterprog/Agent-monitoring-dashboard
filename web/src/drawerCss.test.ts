import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('side panel CSS', () => {
  it('a resize drag does not toggle the panel animation (removing animation:none replays the slide-in, so the second click of a double-click lands on the graph and closes the panel)', () => {
    const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
    const rules = [...css.matchAll(/body\.dragging-x \.drawer\{([^}]*)\}/g)].map(m => m[1]);
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).not.toMatch(/animation/);
  });
});

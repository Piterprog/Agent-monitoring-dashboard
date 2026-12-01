import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'motion.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('first-load reveal', () => {
  it('fades in place: no card moves on refresh (agentlets and edges are drawn at the final position)', () => {
    const kf = /@keyframes m-reveal\{([^}]*\{[^}]*\})*[^}]*\}/.exec(css)?.[0] ?? '';
    expect(kf).toContain('opacity:0');
    expect(kf).not.toContain('transform');
  });
});

describe('token delta never overlaps its label', () => {
  const m = fs.readFileSync(path.join(__dirname, 'motion.css'), 'utf8');
  it('while a "+1.2k" delta is shown the label under the number stays hidden (not a one-shot animation that comes back under a restarted delta)', () => {
    expect(m).toMatch(/\.rk span:has\(> \.mnum > \.mdelta\) > i\{opacity:0;animation:none\}/);
    expect(m).toMatch(/\.rk span > i\{transition:opacity/);
  });
});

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

describe('token-type colours do not borrow model colours', () => {
  const main = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const hue = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return -1; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
  it('output, cache writes and input are shades of one blue in both themes (purple is Opus, teal-green is Haiku)', () => {
    for (const block of [/:root,\[data-theme=light\]\{([^}]*)\}/, /\[data-theme=dim\]\{([^}]*)\}/]) {
      const b = block.exec(main)![1];
      for (const t of ['c-out', 'c-cw', 'c-inp']) {
        const h = hue(new RegExp(`--${t}:(#[0-9A-Fa-f]{6})`).exec(b)![1]);
        expect(h, t).toBeGreaterThanOrEqual(205); expect(h, t).toBeLessThanOrEqual(232);
      }
    }
  });
  it('skill and MCP chips keep their own colours', () => {
    expect(main).toMatch(/\.tchip\.skill\{[^}]*var\(--c-skill\)/);
    expect(main).toMatch(/\.tchip\.mcp\{[^}]*var\(--c-mcp\)/);
  });
});

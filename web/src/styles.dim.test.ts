import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const dim = /\[data-theme=dim\]\{([^}]*)\}/.exec(css)![1];
const tok = (n: string) => new RegExp(`--${n}:(#[0-9A-Fa-f]{6})`).exec(dim)![1];
const lum = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('dim theme is drawn crisply', () => {
  it('cards stand off the canvas, borders show on cards, text is high-contrast', () => {
    expect(ratio(tok('panel'), tok('bg'))).toBeGreaterThanOrEqual(1.25);
    expect(ratio(tok('line'), tok('panel'))).toBeGreaterThanOrEqual(1.7);
    expect(ratio(tok('txt'), tok('panel'))).toBeGreaterThanOrEqual(12);
    expect(ratio(tok('mut'), tok('panel'))).toBeGreaterThanOrEqual(6);
  });
  it('the selected card keeps its ring in dim (the hairline highlight must not replace it)', () => {
    const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(flat).toMatch(/\[data-theme=dim\] \.node\.sel[^{]*\{[^}]*box-shadow:0 0 0 3px/);
  });
  it('raised surfaces get a hairline top highlight instead of a soft shadow', () => {
    expect(css).toMatch(/\[data-theme=dim\] \.card,\[data-theme=dim\] \.node[^{]*\{[^}]*box-shadow:inset 0 1px 0 rgba\(255,255,255,\.05\)/);
  });
});

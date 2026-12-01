import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const light = /:root,\[data-theme=light\]\{([^}]*)\}/.exec(css)![1];
const tok = (n: string) => new RegExp(`--${n}:(#[0-9A-Fa-f]{6})`).exec(light)![1];
const lum = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };

describe('light theme is easy on the eyes', () => {
  it('no near-white glare: the brightest surface stays under ~85% luminance; text keeps strong contrast', () => {
    for (const t of ['bg', 'hdr', 'panel', 'panel2', 'drawer']) expect(lum(tok(t))).toBeLessThan(0.73);
    expect((lum(tok('panel')) + 0.05) / (lum(tok('txt')) + 0.05)).toBeGreaterThan(11);
  });
});

describe('light theme contrast (WCAG AA 4.5:1 for small text)', () => {
  const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
  it('--dim is dark enough on the header and panels; the header\'s live / warning numbers mix enough text colour in', () => {
    expect(css).toMatch(/--dim:#575E6B/);
    expect(h).toMatch(/b\.kpi-live\{color:color-mix\(in srgb,var\(--live\) 60%,var\(--txt\)\)\}/);
    expect(h).toMatch(/\.limchip\.warn\{color:color-mix\(in srgb,var\(--wait\) 80%,var\(--txt\)\)\}/);
  });
});

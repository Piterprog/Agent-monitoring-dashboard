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
    expect(css).toMatch(/--dim:#4F5663/); // AA on the page background too, not only on panels
    expect(h).toMatch(/b\.kpi-live\{color:color-mix\(in srgb,var\(--live\) 60%,var\(--txt\)\)\}/);
    expect(h).toMatch(/\.limchip\.warn\{color:color-mix\(in srgb,var\(--wait\) 80%,var\(--txt\)\)\}/);
  });
});

describe('light theme meets WCAG AA where it failed (design review)', () => {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const graph = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const rule = (src: string, sel: string) => new RegExp(`(?:^|[}\\s,])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`).exec(src)?.[1] ?? '';

  it('primary buttons: white text on a fill that reaches 4.5:1 (the brand orange gives 3.1:1)', () => {
    expect(ratio(tok('onbrand'), tok('pri'))).toBeGreaterThanOrEqual(4.5);
    expect(rule(flat, '.btn.pri')).toMatch(/background:var\(--pri\)/);
  });
  it('the "needs you" ink reads at 4.5:1 on cards, tiles and the tinted tip card too (it gave 4.1–4.4:1), and is set once', () => {
    expect(css.match(/--wait-ink:#[0-9A-Fa-f]{6}/g)).toHaveLength(1);
    for (const bg of [tok('tile'), tok('inl'), tok('rootbg'), tok('waitbg'), '#CFCBC3']) expect(ratio(tok('wait-ink'), bg ?? '')).toBeGreaterThanOrEqual(4.5);
  });
  it('PRESS START on the welcome page reads at 4.5:1 on the page', () => {
    expect(ratio(tok('press-ink'), tok('bg'))).toBeGreaterThanOrEqual(4.5);
    expect(rule(flat, '.onb-press')).toMatch(/color:var\(--press-ink\)/);
  });
  it('amber words (the permission line, "open in another terminal") use the dark amber ink', () => {
    expect(rule(graph, '.canvas .node.root .rnow.ask .lastact')).toMatch(/color:var\(--wait-ink\)/);
    expect(rule(flat, '.openterm small')).toMatch(/color:var\(--wait-ink\)/);
  });
  it('the welcome hint and its privacy footer use the muted ink (4.9:1), not --dim (4.1:1 on the page)', () => {
    expect(rule(flat, '.onb-hint')).toMatch(/color:var\(--mut\)/);
    expect(rule(flat, '.onb-foot')).toMatch(/color:var\(--mut\)/);
  });
  it('session cards stand off the canvas, and the side panel stat tiles stand off the panel', () => {
    expect(rule(flat, '.node.root')).toMatch(/background:var\(--rootbg\)/);
    expect(ratio(tok('rootbg') ?? '', tok('bg'))).toBeGreaterThanOrEqual(1.15);
    expect(rule(flat, '.drawer .stats div')).toMatch(/background:var\(--tile\)/);
    expect(tok('tile')).not.toBe(tok('drawer'));
  });
});

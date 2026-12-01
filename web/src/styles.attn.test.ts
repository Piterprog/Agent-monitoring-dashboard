import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');

describe('attention panel animation', () => {
  it('its open and close animations keep it centred (translateX(-50%) in every frame), so it never jumps', () => {
    const anim = /\.attn\{[^}]*animation:([a-z0-9-]+)/.exec(css)?.[1];
    expect(anim).toBeDefined();
    const frames = new RegExp(`@keyframes ${anim}\\{([^@]*)\\}\\s*(?:\\n|$)`).exec(css)?.[1] ?? '';
    for (const t of frames.match(/transform:[^;}]+/g) ?? []) expect(t).toContain('translateX(-50%)');
    expect(frames).toContain('translateX(-50%)');
  });
});

describe('the page never scrolls as a whole', () => {
  it('html and body clip, so scrollIntoView or focus can never move the whole app', () => {
    expect(css).toMatch(/html\{overflow:clip\}/);
    expect(css).toMatch(/body\{position:fixed;inset:0;overflow:clip\}/);
  });
});

describe('Plan & limits highlight', () => {
  it('uses its own class: .focus is the full-screen overlay and would cover the whole app', () => {
    expect(css).toMatch(/\.fld\.spot\{/);
    expect(css).not.toMatch(/\.fld\.focus\{/);
  });
});

describe('header plan-limits figure', () => {
  it('looks like the other header figures: same size as a number, no pill border', () => {
    expect(css).toMatch(/\.kpi \.limchip\{[^}]*font-size:var\(--fs-xl\)[^}]*border:0[^}]*\}/);
  });
});

describe('no Wall styles left (the Wall view was removed)', () => {
  it('styles.css and motion.css have no Wall rules (#vF, .tile, its sub-agent rows)', () => {
    const motion = fs.readFileSync(path.join(__dirname, 'styles/motion.css'), 'utf8');
    for (const c of [css, motion]) {
      const sels = c.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
      expect(sels.filter(x => /#vF\b|\.tile(?![\w-])|\.wrow|\.wagent|\.tneed|\.tnow/.test(x))).toEqual([]);
    }
  });
});

describe('header figures typography', () => {
  it('numbers use the UI font with tabular figures (not mono); no underline under Enable', () => {
    expect(css).toMatch(/header \.kpi b,header \.kpi \.limchip\{[^}]*font-family:var\(--sans\)[^}]*font-variant-numeric:tabular-nums/);
    expect(css).toMatch(/header \.kpi \.limchip\.off\{[^}]*text-decoration:none/);
  });
});

describe('bell panel motion and look', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  it('opens and closes in place from under the bell (no sideways translate), in the page\'s popover style', () => {
    expect(all).toMatch(/header \.bellwrap \.attn\{[^}]*animation:bellin[^}]*transform-origin:top right/);
    expect(all).toMatch(/header \.bellwrap \.attn\.closing\{[^}]*animation:bellout/);
    expect(all).toMatch(/@keyframes bellin\{from\{opacity:0;transform:translateY\(-4px\) scale\(\.98\)\}\}/);
    expect(all).not.toMatch(/@keyframes bellin[^}]*translateX/);
  });
  it('header icon buttons are alive: soft hover fill with a transition, the bell rings a little on hover and stays lit while open', () => {
    expect(all).toMatch(/header \.iconbtn\{[^}]*transition:/);
    expect(all).toMatch(/header \.iconbtn:hover\{[^}]*background:/);
    expect(all).toMatch(/header \.bell:hover \.ti\{[^}]*animation:bellswing/);
    expect(all).toMatch(/header \.bell\[aria-expanded=true\]\{/);
  });
});

describe('Clear all button', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  it('a quiet text button on the right, next to ✕, with a soft hover fill', () => {
    expect(all).toMatch(/\.attn \.attn-h \.clr\{[^}]*margin-left:auto[^}]*border:0[^}]*background:none/);
    expect(all).toMatch(/\.attn \.attn-h \.clr:hover\{[^}]*background:/);
    expect(all).toMatch(/\.attn \.attn-h \.clr \+ \.x\{margin-left:2px\}/);
  });
});

describe('bell count colour', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  it('new finished turns: a green dot with the count (Claude Code success green); someone waiting stays amber', () => {
    expect(all).toMatch(/header \.bell:not\(\.urgent\) \.bell-n\{background:var\(--ok\);color:#fff/);
  });
});

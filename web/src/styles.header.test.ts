import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
/** the body of each `@media (max-width:Npx)` block in header.css */
const media = (px: number) => [...css.matchAll(new RegExp(`@media \\(max-width:${px}px\\)\\{((?:[^{}]|\\{[^}]*\\})*)\\}`, 'g'))].map(m => m[1]).join('\n');
const tsx = fs.readFileSync(path.join(__dirname, 'components/Header.tsx'), 'utf8');

describe('header at narrow widths', () => {
  it('the right-side buttons, logo and tabs never shrink; the KPI block is what gives way', () => {
    expect(css).toMatch(/header>\.iconbtn[^{]*\{[^}]*flex:none/);
    expect(css).toMatch(/header>\.hgreet[^{]*\{[^}]*flex:none/);
    expect(css).toMatch(/header \.kpis\{[^}]*min-width:0/);
  });
  it('KPI labels go first (the sessions KPI keeps "Working"), then Tokens / min, then the sessions figure', () => {
    expect(media(1180)).toMatch(/header \.kpis \.kpi:not\(\.kpi-sess\) i\{[^}]*display:none/);
    expect(media(1024)).toMatch(/header \.kpis \.kpi-tpm\{[^}]*display:none/);
    expect(media(760)).toMatch(/header \.kpis \.kpi-sess\{[^}]*display:none/);
    expect(tsx).toMatch(/className="kpi inl kpi-tpm"/);
    expect(tsx).toMatch(/kpi inl kpi-sess/);
  });
  it('below 900px the logo keeps its mark, the tabs stay icons', () => {
    const m = media(900);
    expect(m).toMatch(/header \.logo>span\{[^}]*display:none/);
    expect(m).toMatch(/gap:10px/);
  });
});

describe('header at 110%', () => {
  it('media queries see the real window, the layout is 10% smaller: Tokens / min gives way below 2100px so the right buttons never leave the screen', () => {
    const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
    expect(all).toMatch(/@media \(max-width:2100px\)\{header \.kpis \.kpi-tpm\{display:none\}\}/);
  });
});

describe('header blocks are one height', () => {
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
  it('the KPI block on the right is exactly as tall as the tab bar on the left (40px each)', () => {
    expect(h).toMatch(/header \.kpis\{[^}]*height:40px[^}]*box-sizing:border-box/);
    expect(h).toMatch(/header>\.tabs\{[^}]*height:40px[^}]*box-sizing:border-box/);
  });
});

describe('header figures breathe', () => {
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
  it('KPI figures are a step smaller (fs-md, 18px line) so they keep space from the block edges', () => {
    expect(h).toMatch(/header \.kpis \.kpi \.limchip\{[^}]*font-size:var\(--fs-md\)[^}]*line-height:18px/);
  });
});

describe('header KPIs read like the filter chips', () => {
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
  it('one line each: the label first, the number at the end ("Sessions working 1 / 9 open"); the limit rows sit side by side', () => {
    expect(h).toMatch(/header \.kpis \.kpi\.inl\{[^}]*flex-direction:row;[^}]*align-items:baseline/);
    expect(h).toMatch(/header \.kpis \.kpi\.inl i\{[^}]*margin-top:0/);
    expect(h).toMatch(/header \.kpis \.kpi\.kpi-lim \.limchip\{[^}]*flex-direction:row/);
  });
});

describe('header KPIs stay compact', () => {
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8');
  it('now the views live in the left rail, the KPI block is a compact group on the right (natural widths, even padding), never stretched across the header', () => {
    expect(h).toMatch(/header \.kpis\{flex:0 1 auto;margin-left:auto\}\s*header \.kpis>\.kpi\{flex:none;[^}]*padding:0 18px/);
  });
});

describe('header icons come alive on hover', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const icons = fs.readFileSync(path.join(__dirname, 'components/icons.tsx'), 'utf8');
  it('settings: three whole lines with knobs on top; on hover the knobs slide to the other side', () => {
    expect(icons).toMatch(/settings: '[^']*class="k1"[^']*class="k2"[^']*class="k3"/);
    expect(all).toMatch(/header \.iconbtn:hover \.ti \.k1\{transform:translateX\(-?[\d.]+px\)\}/);
    expect(all).toMatch(/\.ti \.k1,\.ti \.k2,\.ti \.k3\{[^}]*transition:transform/);
  });
  it('moon and sun turn a little; with the reduced-motion switch', () => {
    expect(all).toMatch(/header \.iconbtn:hover \.ti\.i-moon\{transform:rotate/);
    expect(all).toMatch(/header \.iconbtn:hover \.ti\.i-sun\{transform:rotate/);
    // the old "?" button is gone: no CSS left for it
    expect(all).not.toMatch(/kbdbtn/);
    expect(all).toMatch(/prefers-reduced-motion:reduce\)\{header \.iconbtn \.ti,header \.iconbtn \.ti \*/);
  });
});

describe('left rail', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  it('the views live in a narrow icon rail on the left (labels in hover tips), the page starts right of it', () => {
    expect(tsx).toMatch(/<nav className="tabs rail" aria-label="Views">/);
    expect(all).toMatch(/nav\.tabs\.rail\{[^}]*position:fixed[^}]*left:0[^}]*width:56px/);
    expect(all).toMatch(/main\{left:56px\}/);
    expect(all).toMatch(/nav\.tabs\.rail button::after\{content:attr\(data-label\)/);
  });
});

describe('rail icons come alive on hover', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const icons = fs.readFileSync(path.join(__dirname, 'components/icons.tsx'), 'utf8');
  it('each view icon has its own small move (graph nodes spread, bars bounce, the line redraws, the plug plugs in, the clock winds back)', () => {
    for (const k of ['g-n1', 'g-n2', 'u-b1', 'u-b2', 'u-b3', 'a-line', 't-plug', 'h-hand']) expect(icons).toContain(`class="${k}"`);
    for (const k of ['g-n1', 'u-b2', 'a-line', 't-plug', 'h-hand']) expect(all).toMatch(new RegExp(`nav\\.tabs\\.rail button:hover \\.${k}\\{`));
    expect(all).toMatch(/prefers-reduced-motion:reduce\)\{nav\.tabs\.rail button \.ti \*/);
  });
  it('Claude Code (settings): the cog turns and its hub pulses', () => {
    for (const k of ['c-cog', 'c-hub']) expect(icons).toContain(`class="${k}"`);
    for (const k of ['c-cog', 'c-hub']) expect(all).toMatch(new RegExp(`nav\\.tabs\\.rail button:hover \\.${k}\\{`));
  });
});

describe('header KPI on a narrow window', () => {
  const h = fs.readFileSync(path.join(__dirname, 'styles/header.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('the sessions KPI keeps its "Working" label (it read "1 / 10 open" alone)', () => {
    expect(h).not.toMatch(/header \.kpis \.kpi i\{display:none\}/);
    expect(h).toMatch(/header \.kpis \.kpi:not\(\.kpi-sess\) i\{display:none\}/);
  });
});

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** every selector list that sets this declaration */
const selectorsWith = (decl: string) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => m[2].includes(decl)).flatMap(m => m[1].split(',').map(s => s.trim()));

describe('prose wraps without orphan words', () => {
  it('subtitles and explanatory notes use text-wrap:pretty', () => {
    const pretty = selectorsWith('text-wrap:pretty');
    for (const sel of ['.psub', '.usage-note', '.tk-note', '.drawer .task', '.drawer .sub', '.card .sub']) expect(pretty).toContain(sel);
  });
  it('headings use text-wrap:balance', () => {
    const bal = selectorsWith('text-wrap:balance');
    for (const sel of ['h1', 'h2', 'h3']) expect(bal).toContain(sel);
  });
  it('a .nowrap helper keeps short meta ("updated 4s ago") in one piece', () => {
    expect(selectorsWith('white-space:nowrap')).toContain('.nowrap');
  });
});

describe('Usage KPI tiles', () => {
  it('one compact full-width strip: 4 across, content height (no stretching, no spread-out tiles), 2×2 under 900px, 1 column under 520px', () => {
    const rule = /\.ugrid>\.ktiles\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('grid-template-columns:repeat(4,minmax(0,1fr))');
    expect(rule).toContain('align-self:start');
    expect(rule).not.toContain('space-evenly');
    expect(rule).not.toContain('align-content:stretch');
    // fewer tiles (short retention) fill the row instead of leaving an empty column
    expect(css).toMatch(/\.ugrid>\.ktiles\.n3\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}/);
    expect(css).toMatch(/\.ugrid>\.ktiles\.n2\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
    expect(css).toMatch(/@media \(max-width:900px\)\{[^}]*\.ugrid>\.ktiles[^{]*\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
    expect(css).toMatch(/@media \(max-width:520px\)\{[^}]*\.ugrid>\.ktiles[^{]*\{grid-template-columns:1fr\}/);
  });
});

describe('limit forecast tones', () => {
  it('note is amber from the theme token (light and dim both define --wait-ink, its text shade); bad stays red', () => {
    expect(selectorsWith('color:var(--wait-ink)')).toContain('.lb-fc.note');
    expect(selectorsWith('color:var(--err-ink)')).toContain('.lb-fc.bad');
    for (const theme of [/:root,\[data-theme=light\]\{[^}]*--wait:/, /\[data-theme=dim\]\{[^}]*--wait:/]) expect(css).toMatch(theme);
  });
});

describe('Plan & limits: the plan line (Usage) and the card (Analysis)', () => {
  it('the plan line wraps on a narrow screen; Change plan goes to the far end', () => {
    expect(css).toMatch(/\.plansum \.planrow\{[^}]*flex-wrap:wrap/);
    expect(css).toMatch(/\.plansum \.planchg\{[^}]*margin-left:auto/);
  });
  it('the limit rows of the Analysis card sit side by side when there is room', () => {
    expect(css).toMatch(/\.limcard \.limrows\{[^}]*grid-template-columns:repeat\(auto-fit,minmax\(/);
  });
  it('no styles left for the removed weekly planner and By model', () => {
    expect(css).not.toMatch(/\.lplan|\.plangrid|\.bymodel/);
  });
});

describe('limit bar track', () => {
  it('the empty part of a limit bar is visible against the card in both themes (line colour, not panel2)', () => {
    expect(css).toMatch(/\.lbar\{[^}]*background:var\(--line\)/);
  });
});

describe('side panel actions', () => {
  it('Open in terminal and Chat sit side by side with a gap, styled in the always-loaded sheet (chat.css loads only with a chat window)', () => {
    expect(css).toMatch(/\.openterm \.ot-acts\{display:flex;flex-wrap:wrap;gap:8px;align-items:center\}/);
    expect(css).toMatch(/\.chatbtn\{display:inline-flex;align-items:center;gap:6px\}/);
  });
});

describe('Analysis delegation table', () => {
  it('"12 h 11 m" stays on one line in the time column', () => {
    const a = fs.readFileSync(path.join(__dirname, 'styles/analysis.css'), 'utf8');
    expect(a).toMatch(/\.drow \.v\{[^}]*white-space:nowrap/);
  });
});

describe('chat window header', () => {
  const c = fs.readFileSync(path.join(__dirname, 'styles/chat.css'), 'utf8');
  it('one row: the state pill never shrinks, the model and mode badges give way (no wrap into the body)', () => {
    expect(c).toMatch(/\.cw-st\{[^}]*overflow:hidden/);
    expect(c).not.toMatch(/\.cw-st\{[^}]*flex-wrap:wrap/);
    expect(c).toMatch(/\.cw-st \.spill\{[^}]*flex:none/);
  });
  it('a locked chat shows no "continues this conversation" line above the calm box', () => {
    expect(c).toMatch(/\.cw-body \.chat:has\(\.chat-compose\.locked\) \.chat-h/);
  });
});

describe('Analysis entrance motion', () => {
  it('the fade-in ends at each mark\'s own opacity (the pace wash stays a 10% tint), and is off with reduced motion', () => {
    const a = fs.readFileSync(path.join(__dirname, 'styles/analysis.css'), 'utf8');
    expect(a).toMatch(/@keyframes a-fade\{from\{opacity:0\}\}/);
    expect(a).toMatch(/@media \(prefers-reduced-motion:no-preference\)\{[^@]*a-grow/);
  });
});

describe('side panel title', () => {
  it('the state pill never breaks across lines next to a long title (it moves whole)', () => {
    expect(selectorsWith('white-space:nowrap')).toContain('.drawer .hd h2 .spill');
  });
});

describe('dialogs', () => {
  it('table text inside a dialog wraps (the shortcuts help never scrolls sideways)', () => {
    expect(selectorsWith('white-space:normal')).toContain('.modal .tbl td');
  });
});

describe('Settings layout', () => {
  it('section headings; minute and time fields keep their own width; checkboxes line up with the first line of their label', () => {
    expect(css).toMatch(/\.modal \.sethead\{/);
    expect(css).toMatch(/\.fld input\[type=number\],\.fld input\[type=time\]\{flex:none\}/);
    expect(css).toMatch(/\.fld\.chk\{[^}]*align-items:flex-start/);
  });
});

describe('crisp type and lines', () => {
  it('Inter with its optical-size axis (small text drawn for small sizes), smoothing on both engines, hairline grid lines snapped to pixels', () => {
    const fonts = fs.readFileSync(path.join(__dirname, 'fonts.css'), 'utf8');
    expect(fonts).toMatch(/inter-latin-opsz-normal\.woff2/);
    expect(fonts).toMatch(/inter-cyrillic-opsz-normal\.woff2/);
    expect(css).toMatch(/html,body\{[^}]*font-optical-sizing:auto/);
    expect(css).toMatch(/html,body\{[^}]*-moz-osx-font-smoothing:grayscale/);
    const a = fs.readFileSync(path.join(__dirname, 'styles/analysis.css'), 'utf8');
    expect(a).toMatch(/\.uchart \.grid\{[^}]*shape-rendering:crispEdges/);
  });
});

describe('default size', () => {
  it('the whole app renders at 110% (it reads better than 100% on a laptop screen)', () => {
    expect(css).toMatch(/html\{[^}]*zoom:1\.1/);
  });
});

describe('table headers on scrolling pages', () => {
  it('tables that scroll with the page (Extensions, Usage, Analysis) keep a static header — sticky misplaces under the 110% zoom and rows showed above it', () => {
    expect(css).toMatch(/#vT \.tbl th,#vU \.tbl th,#vA \.tbl th\{position:static\}/);
  });
});

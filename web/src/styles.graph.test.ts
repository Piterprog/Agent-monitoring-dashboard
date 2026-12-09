import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const rules = (sel: RegExp) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => sel.test(m[1])).map(m => m[2]).join(';');

describe('graph styles', () => {
  it('a long folder path stays on one line above its card (cut at the start, the folder name stays)', () => {
    const r = rules(/\.sesslabel\b/);
    expect(r).toMatch(/white-space:nowrap/);
    expect(r).toMatch(/text-overflow:ellipsis/);
    expect(r).toMatch(/direction:rtl/);
  });
  it('the fold button shows when the card or the button has keyboard focus (not only on hover)', () => {
    expect(css).toMatch(/\.node:focus-visible \.collapse[^{]*\{[^}]*opacity:1/);
    expect(css).toMatch(/\.collapse:focus-visible[^{]*\{[^}]*opacity:1/);
  });
});

describe('card status row', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  // the value a property ends up with across every rule for that exact selector (later rules win)
  const last = (src: string, sel: string, prop: string) => {
    const vals = [...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(m => m[1].split(',').some(s => s.trim() === sel))
      .flatMap(m => [...m[2].matchAll(new RegExp(`(?:^|;)${prop}:([^;]+)`, 'g'))].map(x => x[1].trim()));
    return vals[vals.length - 1];
  };
  it('the status word is never cut ("Closed" must not become "C.")', () => {
    expect(last(css, '.node.root .rmeta .spill', 'flex')).toBe('none');
    expect(last(css, '.node.root .rmeta .spill', 'max-width')).toBeUndefined();
    expect(rules(/^\s*\.node\.root \.rmeta \.spill \.lbl\s*$/)).not.toMatch(/text-overflow:ellipsis/);
  });
  it('the cache bits ("cache cold") give way instead, cut with an ellipsis', () => {
    const slb = last(g, '.canvas .node.root .rmeta .slb', 'flex');
    expect(slb).toBe('0 1 auto');
    expect(g).toMatch(/\.canvas \.node\.root \.rmeta \.slb\{[^}]*min-width:0[^}]*overflow:hidden[^}]*text-overflow:ellipsis/);
  });
});

describe('session card text', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  it('small text on a session card is 12px (11px was hard to read on a dashboard left open all day)', () => {
    expect(g).toMatch(/\.canvas \.node\.root\{[^}]*--fs-2xs:12px/);
    expect(g).toMatch(/\.canvas \.node\.root\{[^}]*--label-size:12px/);
  });
  it('idle and closed cards are not faded with opacity (it took their text under 4.5:1); closed is a dashed outline', () => {
    const all = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)];
    for (const st of ['st-inactive', 'st-closed']) {
      const op = all.filter(m => m[1].split(',').some(x => x.trim() === `.node.root.${st}`)).flatMap(m => [...m[2].matchAll(/opacity:([^;]+)/g)].map(x => x[1]));
      expect(op.at(-1) ?? '1', st).toBe('1');
    }
    expect(css).toMatch(/\.node\.root\.st-closed\{[^}]*border-style:dashed[^}]*background:transparent/);
  });
});

describe('fewer boxes on the cards', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  it('the permission mode on a session card is coloured text like the terminal line, not a boxed badge', () => {
    expect(g).toMatch(/\.canvas \.node\.root \.rmeta \.permbadge\{[^}]*border-color:transparent[^}]*background:none[^}]*padding:0/);
  });
  it("a tile's agent type is plain grey text, not a mono chip in a frame", () => {
    const tg = /\.canvas \.node\.agtile \.tl2 \.tg\{([^}]*)\}/.exec(g)![1];
    expect(tg).toMatch(/border:0/);
    expect(tg).not.toMatch(/var\(--mono\)/);
    expect(tg).toMatch(/color:var\(--mut\)/);
  });
});

describe('sub-agent footer chips', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  it('an MCP / skill chip that does not fit is hidden whole (the row wraps into a clipped second line), never squeezed into a dot', () => {
    expect(g).toMatch(/\.canvas \.node:not\(\.root\) \.ak\{[^}]*flex-wrap:wrap[^}]*height:\d+px/);
    expect(g).toMatch(/\.canvas \.node:not\(\.root\) \.ak \.tchips\{[^}]*flex:none/);
  });
});

describe('card live strip', () => {
  const m = fs.readFileSync(path.join(__dirname, 'styles/motion.css'), 'utf8');
  it('fades out toward both ends (no hard cut next to the rounded corners)', () => {
    expect(m).toMatch(/\.trace \.tbar\{[^}]*mask-image:linear-gradient\(90deg,transparent/);
  });
});

describe('compacting bar width', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  it('the running bar under "Compacting conversation…" spans the whole line (the old 46px context bar rule does not leak in)', () => {
    expect(g).toMatch(/\.canvas \.node\.root \.rnow\.compacting \.cbar\{[^}]*width:auto/);
  });
});

describe('sub-agent tile details', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  it('the agent mark sits inside its square (the graph\'s absolute svg rule does not apply) and the second line starts on the left', () => {
    expect(g).toMatch(/\.canvas \.node\.agtile \.tmark \.ti\{[^}]*position:static/);
    expect(g).toMatch(/\.canvas \.node\.agtile \.tl2 \.tg\{[^}]*margin:0/);
  });
});

describe('soft folding', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  it('Hide N: tiles slide back into their session one after another and fade (not a snap); the generic leave rule skips tiles', () => {
    expect(all).toMatch(/\.node\.leaving:not\(\.done-exit\):not\(\.agtile\)\{opacity:0!important/);
    expect(g).toMatch(/\.canvas \.node\.agtile\.leaving:not\(\.done-exit\)\{[^}]*animation:tile-out/);
    expect(g).toMatch(/@keyframes tile-out\{to\{opacity:0;transform:translateX\(-18px\) scale\(\.97\)\}\}/);
  });
});

describe('a tile finishing', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
  const v = fs.readFileSync(path.join(__dirname, 'views/GraphView.tsx'), 'utf8');
  it('is quiet: no green corner badge or green frame — its mark turns into a soft ✓, it pauses, then slides back into the session', () => {
    expect(v).toMatch(/doneExit && !n\.compact && <span className="doneok"/);
    expect(g).toMatch(/\.canvas \.node\.agtile\.leaving\.done-exit\{[^}]*animation:tile-done/);
    expect(g).toMatch(/\.canvas \.node\.agtile\.done \.cspin::before\{content:"✓"/);
    expect(g).toMatch(/\.canvas \.node\.agtile\.done\{[^}]*border-color:var\(--line\)/);
  });
});

describe('side panel over the Agents graph', () => {
  const all = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const d = fs.readFileSync(path.join(__dirname, 'components/AgentDrawer.tsx'), 'utf8');
  // seen 2026-12-03: the wide panel covered the right column of cards (3 working, 2 visible, no way to scroll to it)
  it('the graph makes room for the panel: its cards reflow into the width left of it (its width: AgentDrawer.test)', () => {
    expect(all).not.toMatch(/#vD\.view\.on\{right:0!important\}/);
    expect(all).toMatch(/body\.docked main>\.view\.on\{right:var\(--drawerw/);
    expect(d).toMatch(/const defaultW = /);
  });
});

describe('the badge row of a session card stays inside the card', () => {
  const strip = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const g = strip('styles/graph.css'), chat = strip('styles/chat.css');
  // seen 2026-12-02: "Approval needed · approve Bash · 53s" pushed "manual mode ⎇ fix/… CLI" past the right edge
  it('the row clips instead of spilling out', () => {
    expect(chat).not.toMatch(/\.rmeta\{overflow:visible\}/);
    expect(g).toMatch(/\.canvas \.node\.root \.rmeta\{[^}]*overflow:hidden/);
  });
  it('the branch gives way first (down to nothing), then a run chip\'s name; the mode, status and source stay whole', () => {
    expect(g).not.toMatch(/\.rbr\{min-width:58px\}/);
    expect(g).toMatch(/\.canvas \.node\.root \.rmeta \.rbr\{[^}]*min-width:0/);
    // "⏵⏵ aut…" read as nothing (QA): the mode is never cut
    expect(g).toMatch(/\.canvas \.node\.root \.rmeta \.permbadge\{[^}]*flex:none/);
  });
});

describe('one colour per meaning on the Agents tab (design review)', () => {
  const flatCss = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const flatGraph = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('"Needs input" is amber everywhere, like the cards that wait for you (the filter tab and group header were blue)', () => {
    expect(flatCss).toMatch(/\.sfilt \.f-you \.fi\{color:var\(--wait-ink\)\}/);
    expect(flatCss).toMatch(/\.ggroup\.g-you\{color:var\(--wait-ink\)\}/);
  });
  it('a model badge has its family colour on every card and tile (no muted override on the graph)', () => {
    expect(flatGraph).not.toMatch(/\.mbadge[^{]*\{[^}]*color:var\(--mut\)/);
  });
});

describe('a sub-agent tile keeps room for what it is doing', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const px = (sel: string, prop: string) => Number(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{[^}]*${prop}:(\\d+)px`).exec(g)?.[1]);
  it('the type (short: no plugin, no default) stays whole up to a cap; the action gives way', () => {
    expect(g).toMatch(/\.canvas \.node\.agtile \.tl2 \.prose\{flex:1 1 auto;min-width:0/);
    expect(g).toMatch(/\.canvas \.node\.agtile \.tl2 \.tg\{flex:none/);
    expect(px('.canvas .node.agtile .tl2 .tg', 'max-width')).toBeLessThanOrEqual(120);
    expect(g).toMatch(/\.canvas \.node\.agtile \.tl2 \.prose:empty\{display:none\}/);
  });
});

describe('a tile with its own sub-agents keeps its Hide button', () => {
  const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('the button sits outside the tile, so such a tile does not clip; its lines clip themselves', () => {
    expect(g).toMatch(/\.canvas \.node\.agtile\.haskids\{overflow:visible\}/);
    expect(g).toMatch(/\.canvas \.node\.agtile :is\(\.tl1,\.tl2\)\{[^}]*overflow:hidden/);
  });
});

describe('the Agents filter and search bar', () => {
  const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('stays one row at every width (it floats over the canvas, so a second row would cover the first group)', () => {
    const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g, ''); // rules outside any media block
    expect(top).toMatch(/#vD \.sbar\{[^}]*flex-wrap:nowrap[^}]*overflow-x:auto/);
  });
});

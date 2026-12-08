import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const theme = (sel: RegExp) => sel.exec(css)?.[1] ?? '';
const light = theme(/:root,\[data-theme=light\]\{([^}]*)\}/), dim = theme(/\[data-theme=dim\]\{([^}]*)\}/);

/** Claude Code 2.1.333's own theme colours (light / dark): claude, warning, success, error, autoAccept, planMode. */
describe('colours follow Claude Code', () => {
  it('working is Claude orange, needs-you is its warning amber, done is its success green, errors its error red', () => {
    for (const [t, w, ok, err] of [[light, '#966C1E', '#2C7A39', '#AB2B3F'], [dim, '#FFC107', '#4EBA65', '#FF6B80']]) {
      expect(t).toContain('--live:#D77757');
      expect(t).toContain('--brand:#D77757');
      expect(t).toContain(`--wait:${w}`);
      expect(t).toContain(`--ok:${ok}`);
      expect(t).toContain(`--err:${err}`);
    }
  });
  it('permission modes: auto = warning, accept edits = autoAccept purple, plan = planMode teal, bypass = error', () => {
    // Claude Code's warning amber, as the terminal's "⏵⏵ auto mode on" — outlined like the other modes, not a solid
    // gold plate: it sits on every card and must not outshout the session's status
    expect(css).toMatch(/:root\[data-theme=dim\] \.permbadge\.p-auto\{color:var\(--wait-ink\)\}/);
    expect(css).not.toMatch(/\.permbadge\.p-auto\{[^}]*background:#FFC107/);
    expect(css).toMatch(/\.permbadge\.p-edits\{color:#8700FF\}/);
    expect(css).toMatch(/\.permbadge\.p-plan\{color:#006666\}/);
    expect(css).toMatch(/:root\[data-theme=dim\] \.permbadge\.p-edits\{color:#AF87FF\}/);
    expect(css).toMatch(/:root\[data-theme=dim\] \.permbadge\.p-plan\{color:#48968C\}/);
  });
});

describe('mode badge on the Agents cards', () => {
  it('keeps its Claude Code colour (auto mode amber, like the terminal\'s "⏵⏵ auto mode on")', () => {
    const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
    expect(g).not.toMatch(/\.canvas \.node\.root \.rmeta \.permbadge[,{][^}]*color:var\(--mut\)/);
  });
});

describe('side panel title', () => {
  it('the title and its state pill never run under the close button', () => {
    expect(css).toMatch(/\.drawer \.hd h2\{[^}]*padding-right:40px/);
  });
});

describe('Completed (your turn) is Claude Code success green everywhere', () => {
  it('pill, dot, card trace, attention rows and the header chip', () => {
    const motion = fs.readFileSync(path.join(__dirname, 'styles/motion.css'), 'utf8');
    expect(css).toMatch(/\.spill\.turn\{--stc:var\(--ok\)\}/);
    expect(css).toMatch(/\.sd\.turn\{background:var\(--ok\)\}/);
    expect(css).toMatch(/\.attn-row\.turn\{box-shadow:inset 3px 0 0 var\(--ok\)\}/);
    expect(motion).toMatch(/\[data-state=turn\]\{--tc:var\(--ok\)\}/);
  });
});

describe('badge text is readable on a card (WCAG AA 4.5:1, light theme)', () => {
  const hex = (x: string) => [0, 2, 4].map(i => parseInt(x.replace('#', '').slice(i, i + 2), 16));
  const lin = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const panel2 = hex(/--panel2:(#[0-9A-Fa-f]{6})/.exec(light)![1]);
  const color = (sel: string) => { const m = new RegExp(`(?:^|[}\\n])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{color:(#[0-9A-Fa-f]{6})\\}`).exec(css); expect(m, sel).not.toBeNull(); return hex(m![1]); };
  // the badge's own 9–10% tint of its colour over the card
  const onTint = (c: number[], t: number) => ratio(c, c.map((v, i) => v * t + panel2[i] * (1 - t)));
  // accept edits / plan mode keep Claude Code's exact terminal colours (pinned above), so they are not listed here
  it.each(['.permbadge.p-auto'])('%s', sel => expect(onTint(color(sel), 0.1)).toBeGreaterThanOrEqual(4.5));
  it.each(['.mbadge.m-opus', '.mbadge.m-sonnet', '.mbadge.m-haiku'])('%s', sel => expect(onTint(color(sel), 0.09)).toBeGreaterThanOrEqual(4.5));
});

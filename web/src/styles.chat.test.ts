import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('journal chat', () => {
  it('its own scroll area, lined up with the journal bar; the focus ring only for the keyboard', () => {
    expect(css).toMatch(/\.chatlog\{[^}]*padding:12px 18px 16px[^}]*max-height:[^;}]+;[^}]*overflow-y:auto/);
    expect(css).toMatch(/\.chatlog:focus\{outline:none\}/);
    expect(css).toMatch(/\.chatlog:focus-visible\{[^}]*box-shadow:inset/);
  });
  it('a group sits on its side and is never wider than a readable line', () => {
    expect(css).toMatch(/\.cg\.me\{[^}]*align-self:flex-end[^}]*max-width:min\(80%,60ch\)/);
    expect(css).toMatch(/\.cg\.ai\{[^}]*align-self:flex-start[^}]*max-width:min\(88%,72ch\)/);
  });
  it('Claude\'s bubble stands off the panel in both themes (its own --bubble token); yours is tinted blue', () => {
    expect(css).toMatch(/:root,\[data-theme=light\]\{[^}]*--bubble:#/);
    expect(css).toMatch(/\[data-theme=dim\]\{[^}]*--bubble:#/);
    expect(css).toMatch(/\.cg\.ai \.cb-b\{[^}]*background:var\(--bubble\)/);
    expect(css).toMatch(/\.cg\.me \.cb-b\{[^}]*background:color-mix\(in srgb,var\(--run\)/);
  });
  it('a prompt keeps its line breaks; long words never widen a bubble', () => {
    expect(css).toMatch(/\.cg\.me \.cb-c\{[^}]*white-space:pre-wrap/);
    expect(css).toMatch(/\.cb-b\{[^}]*overflow-wrap:anywhere/);
  });
  it('a folded message fades out (the text, not the bubble) above its Show more button', () => {
    expect(css).toMatch(/\.cb-b\.fold \.cb-c\{[^}]*max-height:[^;}]+;[^}]*overflow:hidden[^}]*mask-image:linear-gradient/);
  });
  it('group names and day lines are muted (readable), never dim', () => {
    expect(css).toMatch(/\.cg-h\{[^}]*color:var\(--mut\)/);
    expect(css).toMatch(/\.cday\{[^}]*color:var\(--mut\)/);
  });
  it('the journal filter labels never wrap under their counts', () => {
    expect(css).toMatch(/\.jbar \.seg button\{[^}]*white-space:nowrap/);
    expect(css).toMatch(/\.jbar>\.btn\{[^}]*white-space:nowrap[^}]*flex:none/); // "⬇ .md" stays one line
  });
});

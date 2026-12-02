import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('journal chat bubbles', () => {
  it('yours on the right, Claude on the left, neither wider than the panel allows', () => {
    expect(css).toMatch(/\.chatlog\{[^}]*display:flex[^}]*flex-direction:column/);
    expect(css).toMatch(/\.cb\.me\{[^}]*align-self:flex-end/);
    expect(css).toMatch(/\.cb\.ai\{[^}]*align-self:flex-start/);
    expect(css).toMatch(/\.cb\{[^}]*max-width:88%/);
  });
  it('a prompt keeps its line breaks; long words never push the bubble wider', () => {
    expect(css).toMatch(/\.cb\.me \.cb-b\{[^}]*white-space:pre-wrap/);
    expect(css).toMatch(/\.cb-b\{[^}]*overflow-wrap:anywhere/);
  });
  it('the time under a bubble is readable (muted, not dim)', () => {
    expect(css).toMatch(/\.cb-t\{[^}]*color:var\(--mut\)/);
  });
  it('the chat is its own scroll area, so the panel above it stays put', () => {
    expect(css).toMatch(/\.chatlog\{[^}]*max-height:[^;}]+;[^}]*overflow-y:auto/);
  });
  it('lines up with the journal bar (18px sides); the filter labels never wrap under their counts', () => {
    expect(css).toMatch(/\.chatlog\{[^}]*padding:10px 18px 14px/);
    expect(css).toMatch(/\.jbar \.seg button\{[^}]*white-space:nowrap/);
  });
});

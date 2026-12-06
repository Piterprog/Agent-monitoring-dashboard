import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const rule = (sel: string) => { const i = css.lastIndexOf(sel + '{'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('Scheduled tasks: one row per task', () => {
  it('a list, one task under another: opening the prompt of one task never stretches another', () => {
    expect(rule('.stasks')).toContain('flex-direction:column');
    expect(rule('.stasks')).not.toContain('align-items:stretch');
    expect(rule('.st-t')).toContain('-webkit-line-clamp:2');
    // every row's session button starts at the same place (one fixed column on the right)
    expect(css).toMatch(/\.st-side\{grid-area:side;[^}]*width:340px/);
    // a compact list: no wide empty middle between the text and the session
    expect(rule('.stasks')).toContain('max-width:820px');
  });

  it('a closed row has one line of the grid: the text and the session sit level with the middle of the clock', () => {
    expect(css).toMatch(/\.stask\{[^}]*grid-template-areas:"clock main side"[;}]/);
    expect(css).toContain('.stask.open{grid-template-areas:"clock main side" ". details details" ". prompt prompt"}');
    expect(css).not.toMatch(/\.st-clock\{[^}]*align-self:start/);
  });

  it('the countdown digits stay in the text colour (AA); only the ring takes the state colour', () => {
    expect(css).not.toMatch(/\.st-clock\.soon \.st-cd\{color/);
    expect(css).not.toMatch(/\.st-clock\.running \.st-at\{color/);
  });
});

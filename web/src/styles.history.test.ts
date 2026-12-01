import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const hist = fs.readFileSync(path.join(__dirname, 'styles/history.css'), 'utf8');
const day = fs.readFileSync(path.join(__dirname, 'styles/day.css'), 'utf8');
/** every declaration block whose selector list includes `sel`, joined */
const rule = (css: string, sel: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .filter(m => m[1].split(',').map(x => x.trim()).includes(sel)).map(m => m[2]).join(';');

describe('History top layout', () => {
  it('the filter row wraps and the search takes the remaining width', () => {
    expect(rule(hist, '#vH .hfilt')).toMatch(/flex-wrap:wrap/);
    expect(rule(hist, '#vH .hfilt input[type=search]')).toMatch(/flex:1/);
    expect(rule(hist, '#vH .hfilt input[type=search]')).toMatch(/min-width:/);
  });
  it('the summary is a readable line: normal size, muted', () => {
    const r = rule(hist, '#vH .hsummary');
    expect(r).toMatch(/font-size:var\(--fs-sm\)/);
    expect(r).toMatch(/color:var\(--mut\)/);
  });
});

describe('day card styles', () => {
  it('only theme tokens: no hex colours, no gradients, no all-caps', () => {
    for (const css of [hist, day]) {
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b(?![^{]*\{)/i);
      expect(css).not.toMatch(/gradient/);
      expect(css).not.toMatch(/text-transform:uppercase/);
    }
  });
  it('primary numbers are large, the secondary row is quieter', () => {
    expect(rule(day, '.dsum-kpi b')).toMatch(/font-size:var\(--fs-2xl\)/);
    expect(rule(day, '.dsum-more')).toMatch(/font-size:var\(--fs-sm\)/);
    expect(rule(day, '.dsum-more')).toMatch(/color:var\(--mut\)/);
  });
  it('unfinished uses amber only as a small accent, never as error red', () => {
    expect(day).not.toMatch(/var\(--err\)/);
    expect(rule(day, '.dsum-open li::before')).toMatch(/background:var\(--wait\)/);
    expect(rule(day, '.dsum-open li')).not.toMatch(/color:var\(--wait\)/);
  });
  it('the collapse button has a real hit area', () => {
    expect(rule(day, '.dsum-tog')).toMatch(/width:28px/);
    expect(rule(day, '.dsum-tog')).toMatch(/height:28px/);
  });
});

describe('session replay activity rows', () => {
  it('time, agent, tool and text sit in their own columns (the rows lost their grid with the bottom log)', () => {
    const h = fs.readFileSync(path.join(__dirname, 'styles/history.css'), 'utf8');
    expect(h).toMatch(/\.hsess \.ll\{display:grid;grid-template-columns:[^}]*gap:10px/);
    expect(h).toMatch(/\.hsess \.ll span\{[^}]*text-overflow:ellipsis/);
  });
});

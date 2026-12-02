import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const phone = strip(fs.readFileSync(path.join(__dirname, 'styles/phone.css'), 'utf8'));
const app = fs.readFileSync(path.join(__dirname, 'App.tsx'), 'utf8');
/** the body of the phone media block */
const block = /@media \(max-width:600px\)\{([\s\S]*)\}\s*$/.exec(phone.trim())?.[1] ?? '';

describe('phone layout (≤ 600px)', () => {
  it('is loaded by the app, after the shell styles', () => {
    expect(app.indexOf("import './styles/phone.css'")).toBeGreaterThan(app.indexOf("import './styles/shell.css'"));
  });
  it('no 1.1 page zoom on a phone: every CSS pixel of the screen is needed (a 360px card on a 390px screen)', () => {
    expect(block).toMatch(/html\{zoom:1\}/);
  });
  it('the rail becomes a bottom tab bar and the views end above it', () => {
    expect(block).toMatch(/nav\.tabs\.rail\{[^}]*top:auto[^}]*bottom:0[^}]*flex-direction:row/);
    expect(block).toMatch(/main\{[^}]*left:0[^}]*bottom:56px/);
    expect(block).toMatch(/nav\.tabs\.rail :is\(button,\.railgh\)::after\{display:none\}/);
  });
  it('the header limits keep their numbers: the small bars go, the % stays', () => {
    expect(block).toMatch(/header \.kpis \.kpi\.kpi-lim \.lbm\{display:none\}/);
  });
  it('card subtitles go under the title instead of squeezing it', () => {
    expect(block).toMatch(/\.card h4\{[^}]*flex-wrap:wrap/);
    expect(block).toMatch(/\.card h4 small\{[^}]*flex-basis:100%[^}]*text-align:left/);
  });
  it('KPI tiles two by two, legends never break a name, By task keeps Task and Share', () => {
    expect(block).toMatch(/\.ugrid>\.ktiles[^{]*\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    expect(block).toMatch(/\.legend span\{[^}]*white-space:nowrap/);
    expect(block).toMatch(/\.tk th:nth-child\(5\),\.tk td:nth-child\(5\)\{display:none\}/);
  });
  it('Analysis: the glance numbers two by two; the week split one block per row', () => {
    expect(block).toMatch(/\.glance\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    expect(block).toMatch(/\.glance>:last-child:nth-child\(odd\)\{grid-column:1 \/ -1\}/); // an odd last tile leaves no empty cell
    expect(block).toMatch(/\.splits\{grid-template-columns:1fr\}/);
  });
});

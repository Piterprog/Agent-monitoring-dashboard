import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const files = [path.join(__dirname, 'styles.css'), ...fs.readdirSync(path.join(__dirname, 'styles')).filter(f => f.endsWith('.css')).map(f => path.join(__dirname, 'styles', f))];
const css = fs.readFileSync(files[0], 'utf8');
const allCss = files.map(f => fs.readFileSync(f, 'utf8')).join('\n');
const tok = (block: string, name: string) => new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`).exec(block)?.[1];
const light = css.slice(0, css.indexOf('}'));
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

describe('coloured text is readable (WCAG AA) in the light theme', () => {
  it('each status colour has an ink for text that reads at 4.5:1 on the page and on a card', () => {
    for (const n of ['run', 'ok', 'wait', 'err', 'brand']) {
      const ink = tok(light, `${n}-ink`);
      expect(ink, n).toBeDefined();
      expect(ratio(ink!, tok(light, 'bg')!), `${n} on bg`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(ink!, tok(light, 'panel')!), `${n} on panel`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(tok(light, 'dim')!, tok(light, 'bg')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('text takes the ink; the bright colour stays for dots, rings, bars and borders', () => {
    expect(allCss).not.toMatch(/(^|[^-\w])color:var\(--(run|ok|wait|err|brand)\)/m);
  });
});

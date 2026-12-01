import fs from 'node:fs';
import path from 'node:path';

const web = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(web, p), 'utf8');

describe('self-hosted fonts', () => {
  it('index.html loads nothing from another origin (no Google Fonts)', () => {
    const html = read('index.html');
    expect(html).not.toMatch(/\/\/fonts\./);
    expect(html).not.toMatch(/<link[^>]+href="https?:\/\//);
  });

  it('fonts.css declares Inter, JetBrains Mono and Press Start 2P from local packages, with swap', () => {
    const css = read('src/fonts.css');
    for (const fam of ['Inter', 'JetBrains Mono', 'Press Start 2P']) expect(css).toContain(`font-family:'${fam}'`);
    expect(css).not.toMatch(/url\(['"]?https?:/);
    const faces = css.match(/@font-face\{[^}]*\}/g) ?? [];
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(f).toContain('font-display:swap');
  });

  it('every font file referenced exists in node_modules', () => {
    const css = read('src/fonts.css');
    const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map(m => m[1]);
    for (const u of urls) expect(() => require.resolve(u, { paths: [web] })).not.toThrow();
  });

  it('main.tsx imports the fonts before the app styles', () => {
    const main = read('src/main.tsx');
    expect(main.indexOf("import './fonts.css'")).toBeGreaterThan(-1);
    expect(main.indexOf("import './fonts.css'")).toBeLessThan(main.indexOf("import './styles.css'"));
  });
});

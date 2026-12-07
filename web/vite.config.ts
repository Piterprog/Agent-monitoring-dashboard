import { defineConfig, transformWithEsbuild, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Files of public/ that go into the service worker's precache (the manifest is always fetched fresh). */
function publicShell(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel + '/' + e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (/\.(png|svg|ico)$/i.test(e.name)) out.push(r);
    }
  };
  if (fs.existsSync(dir)) walk(dir, '');
  return out.sort();
}

/**
 * Installable app: builds src/sw.ts into dist/sw.js and writes dist/version.json. The build id is a hash of
 * the output (so an unchanged web build keeps its id across Docker rebuilds) and is stamped into index.html as
 * <meta name="av-build">; the page compares it with /version.json to offer "New version — Reload".
 */
function avPwa(): Plugin {
  return {
    name: 'av-pwa',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_opts, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset') throw new Error('av-pwa: index.html is not in the bundle');
      const files = Object.keys(bundle).filter(f => f !== 'index.html').sort();
      const shell = [...files.filter(f => f.startsWith('assets/')).map(f => '/' + f), ...publicShell(path.join(here, 'public'))];
      const sw = await transformWithEsbuild(fs.readFileSync(path.join(here, 'src/sw.ts'), 'utf8'), 'sw.ts', { format: 'iife', target: 'es2020', minify: true });
      const h = createHash('sha256');
      for (const f of files) { const c = bundle[f]; h.update(f); h.update(c.type === 'chunk' ? c.code : c.source); }
      for (const f of shell) if (!f.startsWith('/assets/')) h.update(f + fs.statSync(path.join(here, 'public', f)).size);
      h.update(sw.code);
      const build = h.digest('hex').slice(0, 12);
      html.source = String(html.source).replace('</head>', `<meta name="av-build" content="${build}" />\n</head>`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `var __AV_BUILD__=${JSON.stringify(build)},__AV_PRECACHE__=${JSON.stringify(shell)};\n${sw.code}` });
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) + '\n' });
    },
  };
}

export default defineConfig({
  plugins: [react(), avPwa()],
  server: { port: 5173, proxy: { '/api': `http://127.0.0.1:${process.env.AV_API_PORT ?? 7420}`, '/ws': { target: `ws://127.0.0.1:${process.env.AV_API_PORT ?? 7420}`, ws: true } } },
  test: { globals: true, environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/test-setup.ts'], // CI runners are several times slower than a laptop
    testTimeout: process.env.CI ? 30_000 : 5_000 },
});

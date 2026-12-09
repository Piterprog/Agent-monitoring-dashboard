#!/usr/bin/env node
// Takes the README screenshots from a running dashboard (normally the demo one, see make-demo.mjs) with headless
// Chrome at 2x pixel density, so text stays sharp on GitHub. Talks to Chrome over the DevTools protocol on localhost.
//
//   node scripts/demo/shoot.mjs http://localhost:7431 docs/screenshots
//   CHROME=/path/to/chrome node scripts/demo/shoot.mjs …      (default: Google Chrome on macOS, else google-chrome)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = process.argv[2] ?? 'http://localhost:7431';
const outDir = path.resolve(process.argv[3] ?? 'docs/screenshots');
const only = process.argv[4]?.split(',');
const CHROME = process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

/** name, route, viewport (CSS px), settings for the shot and a page script run before it */
const SHOTS = [
  { name: 'agents', hash: '#/graph', w: 1600, h: 1060, settings: { sessionFilter: 'work' } },
  { name: 'agents-dim', hash: '#/graph', w: 1600, h: 1000, dark: true },
  { name: 'panel', hash: '#/graph', w: 1600, h: 900, settings: { sessionFilter: 'work' }, run: `[...document.querySelectorAll('.node.root')].find(n => n.textContent.includes('Per-tenant'))?.click(); setTimeout(() => document.getElementById('dtab-details')?.click(), 600)` },
  { name: 'chats', hash: '#/chats', w: 1600, h: 900, run: `[...document.querySelectorAll('.chats button, [role=button]')].find(b => b.textContent.trim().startsWith('Per-tenant'))?.click()` },
  // Chats with the side panel on its Workflow section (the run's phases and agents)
  { name: 'workflow', hash: '#/chats', w: 1600, h: 900, run: `localStorage.setItem('av.chats.sideView', 'workflow'); [...document.querySelectorAll('.chats button, [role=button]')].find(b => b.textContent.trim().startsWith('Release audit'))?.click(); setTimeout(() => document.querySelector('.btn.dpanel:not(.on)')?.click(), 700)` },
  { name: 'remote', hash: '#/graph', w: 1600, h: 900, settings: { sessionFilter: 'work' }, run: `[...document.querySelectorAll('.node.root')].find(n => n.textContent.includes('Per-tenant'))?.click(); setTimeout(() => document.querySelector('.rcbtn')?.click(), 700)` },
  { name: 'cloud', hash: '#/chats', w: 1600, h: 900, run: `document.querySelector('ul[aria-label="Cloud"] .ch-row')?.click()` },
  { name: 'tips', hash: '#/tips', w: 1600, h: 1000 },
  { name: 'scheduled', hash: '#/scheduled', w: 1360, h: 620 },
  { name: 'usage', hash: '#/usage', w: 1360, h: 1100 },
  { name: 'analysis', hash: '#/analysis', w: 1360, h: 1100 },
  { name: 'sessions', hash: '#/sessions', w: 1360, h: 820 },
  { name: 'extensions', hash: '#/extensions', w: 1360, h: 820 },
  { name: 'claude-code', hash: '#/claude-code/settings', w: 1600, h: 1000 },
  { name: 'claude-hooks', hash: '#/claude-code/hooks', w: 1600, h: 1000 },
  { name: 'welcome', hash: '#/welcome', w: 1360, h: 820 },
].filter(s => !only || only.includes(s.name));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'av-shoot-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--window-size=1600,1100', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 50; i++) {
    try { const l = await (await fetch('http://127.0.0.1:9333/json/list')).json(); const p = l.find(t => t.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch { /* starting */ }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

try {
  const ws = new WebSocket(await target());
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let id = 0; const wait = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; wait.set(i, m => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = expression => send('Runtime.evaluate', { expression, awaitPromise: true });

  await send('Page.enable');
  await send('Page.navigate', { url: base });
  await sleep(1500);
  // no "turn on desktop notifications" nudge on the pictures
  await evaluate(`localStorage.setItem('av-notify-nudge','no')`);
  fs.mkdirSync(outDir, { recursive: true });
  for (const s of SHOTS) {
    await send('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 2, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: s.dark ? 'dark' : 'light' }] });
    // the app theme is a setting (light / dim), shared by every tab of this demo server
    await evaluate(`fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ sessionFilter: 'all', ...s.settings, theme: s.dark ? 'dim' : 'light' }))} })`);
    await send('Page.navigate', { url: `${base}/${s.hash}` });
    await sleep(500);
    await send('Page.reload', { ignoreCache: true });
    await sleep(3500);
    if (s.run) { await evaluate(s.run); await sleep(1500); }
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const f = path.join(outDir, `${s.name}.png`);
    fs.writeFileSync(f, Buffer.from(data, 'base64'));
    console.log(f);
  }
  ws.close();
} finally {
  chrome.kill();
  await new Promise(r => (chrome.exitCode !== null ? r() : chrome.once('exit', r)));
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

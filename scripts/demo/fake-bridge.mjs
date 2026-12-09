// A stand-in chat helper for the README screenshots: answers /health (current, answering on) and the Claude Code
// screen's reads from the made-up home — the real readers in helper/claudeconfig.mjs, nothing else — and a made-up cloud
// session for Chats → Cloud. It runs no claude, starts no chat and writes nothing (every write is refused).
//
//   BPORT=7439 AV_V=<version> node scripts/demo/fake-bridge.mjs <demo-home>
import http from 'node:http';
import path from 'node:path';
import { readSettings, memoryFiles, readMemory, defsList, defRead, readHooks } from '../../helper/claudeconfig.mjs';

const home = path.resolve(process.argv[2]);
const deps = { claudeDir: path.join(home, 'claude'), home, encodeCwd: c => c.replace(/[^a-zA-Z0-9]/g, '-'), folderError: () => 'not in the demo' };
const READS = { '/config/settings/read': readSettings, '/config/memory/list': memoryFiles, '/config/memory/read': readMemory, '/config/defs/list': defsList, '/config/defs/read': defRead, '/config/hooks/read': readHooks };
http.createServer((q, r) => {
  let body = '';
  q.on('data', c => { body += c; });
  q.on('end', () => {
    r.setHeader('content-type', 'application/json');
    // Run on: Cloud — a made-up cloud session (no claude runs; the link leads nowhere real)
    if (q.method === 'POST' && q.url === '/cloud/start') return r.end(JSON.stringify({ id: 'session_01DemoCloudSession0', url: 'https://claude.ai/code/session_01DemoCloudSession0', title: 'Upgrade the payments SDK to v5' }));
    if (q.url === '/health') return r.end(JSON.stringify({ ok: true, running: [], version: process.env.AV_V, approvals: true }));
    if (q.method === 'POST' && Object.hasOwn(READS, q.url)) {
      let b = {}; try { b = JSON.parse(body || '{}'); } catch { /* empty */ }
      if (b.cwd) delete b.cwd; // the demo's project folders are made up: only your own (user) files
      if (b.scope && b.scope !== 'user') { r.statusCode = 400; return r.end(JSON.stringify({ error: 'not in the demo' })); }
      const { code, ...rest } = READS[q.url](b, deps);
      // the pictures show the paths as they read on your computer, not the temp folder the demo lives in
      r.statusCode = code; return r.end(JSON.stringify(rest).split(deps.claudeDir).join('~/.claude'));
    }
    r.end(JSON.stringify({ paths: [] }));
  });
}).listen(+process.env.BPORT, '127.0.0.1');

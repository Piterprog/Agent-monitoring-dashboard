/**
 * First-index benchmark (not shipped: outside src/). Generates N synthetic sessions into a temp dir and times a full ingest.
 *   cd server && npx tsx scripts/bench-ingest.ts [files=2000] [totalMB=1024] [--keep]
 * All content is synthetic. The DB is a real file (as in Docker), so commit cost is included.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// AV_BENCH_SRC=<dir with another copy of server/src> compares against an older ingester
const SRC = process.env.AV_BENCH_SRC ?? '../src';
const { Ingester } = await import(`${SRC}/ingest/ingester.js`);
const { openDb } = await import(`${SRC}/db/db.js`);
const { Repo } = await import(`${SRC}/db/repo.js`);
const { loadConfig } = await import(`${SRC}/config.js`);
const { FALLBACK_PRICES } = await import(`${SRC}/ingest/pricing.js`);

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const FILES = Number(args[0] ?? 2000);
const TOTAL_MB = Number(args[1] ?? 1024);
const KEEP = process.argv.includes('--keep');
const NOW = Date.now();

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-bench-'));
const projects = path.join(root, 'projects');
fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });

let seq = 0;
const uid = () => `00000000-0000-4000-8000-${(seq++).toString(16).padStart(12, '0')}`;
const filler = (n: number) => 'lorem ipsum dolor sit amet '.repeat(Math.ceil(n / 27)).slice(0, n);

/** one turn ≈ the mix Claude Code writes: prompt, attachment, request mirror, assistant tool call + usage, tool result, narration */
function turn(sid: string, t: number, big: number): string[] {
  const ts = (d: number) => new Date(t + d).toISOString();
  const h = { parentUuid: null, isSidechain: false, userType: 'external', cwd: '/work/bench', sessionId: sid, version: '9.9.9', gitBranch: 'main', entrypoint: 'cli' };
  const call = 'toolu_' + uid().slice(-12), msg = 'msg_' + uid().slice(-12);
  const usage = { input_tokens: 3, output_tokens: 120, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 900 };
  return [
    JSON.stringify({ ...h, type: 'user', uuid: uid(), timestamp: ts(0), message: { role: 'user', content: 'Please change ' + filler(80) } }),
    JSON.stringify({ ...h, type: 'attachment', uuid: uid(), timestamp: ts(1), attachment: { type: 'hook_success', hookName: 'PostToolUse', content: filler(200) } }),
    JSON.stringify({ type: 'api-request-blob', hash: uid(), message: { role: 'user', content: [{ type: 'text', text: filler(Math.floor(big / 3)) }] }, sessionId: sid }),
    JSON.stringify({ ...h, type: 'assistant', uuid: uid(), timestamp: ts(2), requestId: 'req_' + msg, message: { id: msg, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'thinking', thinking: filler(300) }, { type: 'tool_use', id: call, name: 'Bash', input: { command: 'npm test -- ' + filler(40) } }], usage } }),
    JSON.stringify({ ...h, type: 'user', uuid: uid(), timestamp: ts(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: filler(big) }] }, toolUseResult: { stdout: filler(Math.floor(big / 2)), stderr: '' } }),
    JSON.stringify({ ...h, type: 'assistant', uuid: uid(), timestamp: ts(4), requestId: 'req_' + msg + 'b', message: { id: msg + 'b', model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'Done: ' + filler(400) }], usage } }),
    JSON.stringify({ type: 'permission-mode', permissionMode: 'default', sessionId: sid }),
  ];
}

const genStart = performance.now();
const perFile = (TOTAL_MB * 1024 * 1024) / FILES;
let bytes = 0;
for (let i = 0; i < FILES; i++) {
  const dir = path.join(projects, `-work-bench-${i % 40}`);
  fs.mkdirSync(dir, { recursive: true });
  const sid = uid();
  const fd = fs.openSync(path.join(dir, sid + '.jsonl'), 'w');
  let size = 0, t = NOW - 3 * 86_400_000 + i * 60_000;
  while (size < perFile) {
    const s = turn(sid, t, 6000 + (i % 7) * 2000).join('\n') + '\n';
    fs.writeSync(fd, s); size += Buffer.byteLength(s); t += 5000;
  }
  fs.closeSync(fd);
  bytes += size;
}
console.log(`generated ${FILES} files, ${(bytes / 1048576).toFixed(0)} MB in ${((performance.now() - genStart) / 1000).toFixed(1)} s → ${root}`);

const cfg = { ...loadConfig({ HOME: root }), claudeDir: root, claudeJson: path.join(root, 'none.json'), dataDir: root };
const repo = new Repo(openDb(path.join(root, 'bench.db')));
repo.updateSettings({ retentionDays: 30 });
const ing = new Ingester(cfg, repo, { prices: FALLBACK_PRICES });
let lastPct = -10;
ing.on('progress', () => { const x = ing.status().index; const pct = Math.floor((x.bytesDone / Math.max(1, x.bytesTotal)) * 100); if (pct >= lastPct + 10) { lastPct = pct; process.stdout.write(`  ${pct}% (${x.done}/${x.total} files)\n`); } });
let peak = 0;
const mem = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 100);
const t0 = performance.now();
await ing.scanOnce();
const sec = (performance.now() - t0) / 1000;
clearInterval(mem);
const n = (sql: string) => Number((repo.raw.prepare(sql).get() as { n: number }).n);
const s = ing.status?.() ?? { ingest: { lines: 0, skipped: 0, unknown: 0 } };
console.log(`ingest: ${sec.toFixed(1)} s, ${(bytes / 1048576 / sec).toFixed(0)} MB/s, ${(FILES / sec).toFixed(0)} files/s, peak RSS ${(peak / 1048576).toFixed(0)} MB`);
console.log(`stored: ${n('SELECT COUNT(*) AS n FROM sessions')} sessions, ${n('SELECT COUNT(*) AS n FROM events')} events, ${n('SELECT COUNT(*) AS n FROM usage')} usage rows; lines ${s.ingest.lines}, skipped ${s.ingest.skipped}, unknown ${s.ingest.unknown}`);
const t1 = performance.now();
await ing.scanOnce();
console.log(`idle rescan (nothing changed): ${(performance.now() - t1).toFixed(0)} ms`);
if (!KEEP) fs.rmSync(root, { recursive: true, force: true });

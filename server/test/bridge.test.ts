import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error plain ESM helper without types
import { createBridge, validate, claudeArgs, encodeCwd, loadToken, listFolders, startableFolders, answerOf, userContent, folderTrusted, realCwd, stopTerminal, procTicks, addAllowRule, renameSession, bgStart, bgMessage, bgFork, bgRemote, cloudStart, cloudMessage, parseCloudStart, ptyArgv, claudeUpdate, claudeVersion, respawnSession, stopSchedule, approvalsDefault } from '../../helper/bridge.mjs';

const SID = '3e30fe47-2961-4207-8967-49e1c2a2d302';
let dir: string, claudeDir: string, cwd: string, bin: string, srv: any, base: string;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-br-'));
  claudeDir = path.join(dir, 'claude'); cwd = path.join(dir, 'proj');
  fs.mkdirSync(cwd); fs.mkdirSync(path.join(claudeDir, 'projects', encodeCwd(cwd)), { recursive: true });
  fs.writeFileSync(path.join(claudeDir, 'projects', encodeCwd(cwd), `${SID}.jsonl`), '');
  // fake `claude`: reads the user message, asks permission once, reports the answer and exits
  bin = path.join(dir, 'fake-claude.mjs');
  fs.writeFileSync(bin, `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
let step = 0;
rl.on('line', l => {
  const m = JSON.parse(l);
  if (step === 0) { step = 1; out({ type: 'system', args: process.argv.slice(2).join(' '), pwd: process.cwd(), text: m.message.content });
    out({ type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'touch x' } } }); }
  else if (step === 1) { step = 2; out({ type: 'result', answer: m.response.response.behavior, rid: m.response.request_id }); }
});
rl.on('close', () => process.exit(0));
`, { mode: 0o755 });
  srv = createBridge({ token: 'T0K', claudeDir, bin });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
afterEach(() => srv.close());

const post = (p: string, body: object, headers: Record<string, string> = { authorization: 'Bearer T0K' }) =>
  fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const ok = () => ({ sessionId: SID, cwd, message: 'hello there', model: 'claude-haiku-5-5', mode: 'ask' });

describe('chat bridge', () => {
  it('a memory file up to its 512 KB limit can be saved (the body cap of the config routes is not smaller)', async () => {
    const f = path.join(claudeDir, 'CLAUDE.md');
    expect(fs.existsSync(f)).toBe(false);
    const r = await post('/config/memory/write', { path: f, text: 'x'.repeat(300_000), hash: 'none' });
    expect(r.status).toBe(200);
    expect(fs.statSync(f).size).toBe(300_000);
  });
  it('creates a private token once', () => {
    const d = path.join(dir, 'av');
    const t = loadToken(d);
    expect(t).toMatch(/^[0-9a-f]{48}$/);
    expect(loadToken(d)).toBe(t);
    expect(fs.statSync(path.join(d, 'bridge.token')).mode & 0o777).toBe(0o600);
  });

  it('needs the token and refuses browsers', async () => {
    expect((await post('/chat', ok(), {})).status).toBe(401);
    expect((await post('/chat', ok(), { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post('/chat', ok(), { authorization: 'Bearer T0K', origin: 'http://evil.example' })).status).toBe(403);
  });

  it('validates: real session in its folder, sane model, only the two safe modes', () => {
    expect(validate(ok(), claudeDir)).toBeNull();
    expect(validate({ ...ok(), sessionId: '../../etc' }, claudeDir)).toMatch(/sessionId/);
    expect(validate({ ...ok(), cwd: '/tmp' }, claudeDir)).toMatch(/no such session/);
    expect(validate({ ...ok(), model: 'x; rm -rf /' }, claudeDir)).toMatch(/model/);
    expect(validate({ ...ok(), mode: 'bypass' }, claudeDir)).toMatch(/mode/);
    expect(validate({ ...ok(), mode: 'bypassPermissions' }, claudeDir)).toMatch(/mode/);
    // the session's own mode can be used: auto mode and plan mode
    expect(claudeArgs({ ...ok(), mode: 'auto' })).toContain('auto');
    expect(claudeArgs({ ...ok(), mode: 'plan' })).toContain('plan');
    expect(validate({ ...ok(), message: ' ' }, claudeDir)).toMatch(/message/);
    expect(claudeArgs({ ...ok(), mode: 'edits' })).toEqual(['-p', '--resume', SID, '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--permission-prompt-tool', 'stdio', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--thinking-display', 'summarized']);
    // as in the terminal: Claude's thinking comes as a readable summary (headless runs leave it out by default)
    expect(claudeArgs(ok())).toContain('manual');
    expect(claudeArgs(ok()).join(' ')).not.toMatch(/bypass/);
    // a session that is open elsewhere (terminal / background) gets a copy instead
    expect(claudeArgs({ ...ok(), fork: true })).toContain('--fork-session');
    expect(claudeArgs(ok())).not.toContain('--fork-session');
    expect(validate({ ...ok(), fork: 'yes' }, claudeDir)).toMatch(/fork/);
  });

  it("Claude's long answer in a non-Latin script reaches the dashboard whole (no character split between two chunks)", async () => {
    const big = path.join(dir, 'big-claude.mjs');
    fs.writeFileSync(big, `#!/usr/bin/env node
process.stdin.once('data', () => { process.stdout.write(JSON.stringify({ type: 'assistant', text: 'x' + '\u00e9'.repeat(200000) }) + '\\n'); process.stdout.write(JSON.stringify({ type: 'result' }) + '\\n'); });
`, { mode: 0o755 });
    const s2 = createBridge({ token: 'T0K', claudeDir, bin: big });
    await new Promise<void>(r => s2.listen(0, '127.0.0.1', r));
    try {
      const r = await fetch(`http://127.0.0.1:${(s2.address() as AddressInfo).port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer T0K' }, body: JSON.stringify(ok()) });
      const text = await r.text();
      const ans = text.split('\n').filter(Boolean).map(l => JSON.parse(l)).find(o => o.type === 'assistant');
      expect(ans.text.length).toBe(200001);
      expect(ans.text.includes('\ufffd')).toBe(false);
    } finally { s2.close(); }
  });
  it('runs claude in the session folder, relays a permission question and our answer', async () => {
    const r = await post('/chat', ok());
    expect(r.status).toBe(200);
    const rd = r.body!.getReader(); const dec = new TextDecoder(); let buf = ''; const lines: any[] = [];
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); lines.push(o);
        if (o.type === 'control_request') expect((await post('/answer', { sessionId: SID, requestId: 'R1', allow: true })).status).toBe(200);
      }
    }
    expect(lines[0].args).toContain(`--resume ${SID}`);
    expect(lines[0].args).toContain('--permission-prompt-tool stdio');
    expect(lines[0].text).toBe('hello there');
    expect(fs.realpathSync(lines[0].pwd)).toBe(fs.realpathSync(cwd));
    expect(lines.at(-1)).toMatchObject({ type: 'result', answer: 'allow', rid: 'R1' });
    // the answer is in the run's own lines: a reconnect (or another tab) sees the question as answered, not pending again
    expect(lines).toContainEqual({ type: 'bridge_answered', request_id: 'R1', allow: true });
  });

  it('while an update runs, no background hand-over starts (the update restarts this bridge mid-way)', async () => {
    const st = path.join(dir, 'state'); fs.mkdirSync(st);
    fs.writeFileSync(path.join(st, 'update.json'), JSON.stringify({ state: 'running', at: Date.now(), message: 'Building', version: '0.1.0', step: 3, total: 4 }));
    const b = createBridge({ token: 'T0K', claudeDir, bin, stateDir: st });
    await new Promise<void>(r => b.listen(0, '127.0.0.1', r));
    try {
      const u = `http://127.0.0.1:${(b.address() as AddressInfo).port}`;
      for (const route of ['/bg/start', '/bg/message']) {
        const r = await fetch(u + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer T0K' }, body: JSON.stringify(ok()) });
        expect(r.status).toBe(409);
        expect((await r.json()).error).toMatch(/update is running/);
      }
      const h = await (await fetch(u + '/health', { headers: { authorization: 'Bearer T0K' } })).json();
      expect(h.handing).toEqual([]); // hand-overs in progress are reported, so a restart waits for them
    } finally { b.close(); }
  });

  it('a dropped connection does not stop the run: attach replays everything and the question can still be answered', async () => {
    const ac = new AbortController();
    const r = await fetch(base + '/chat', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer T0K' }, body: JSON.stringify(ok()), signal: ac.signal });
    const rd = r.body!.getReader(); let got = '';
    while (!got.includes('control_request')) got += new TextDecoder().decode((await rd.read()).value);
    ac.abort(); // the browser / server went away
    await new Promise(res => setTimeout(res, 50));
    const a = await fetch(base + '/attach?sessionId=' + SID, { headers: { authorization: 'Bearer T0K' } });
    expect(a.status).toBe(200);
    const ard = a.body!.getReader(); let buf = ''; const lines: any[] = [];
    for (;;) {
      const { value, done } = await ard.read(); if (done) break;
      buf += new TextDecoder().decode(value);
      let i; while ((i = buf.indexOf('\n')) >= 0) {
        const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); lines.push(o);
        if (o.type === 'control_request') expect((await post('/answer', { sessionId: SID, requestId: 'R1', allow: true })).status).toBe(200);
      }
    }
    expect(lines[0]).toMatchObject({ type: 'bridge_attach', message: 'hello there' });
    expect(lines.at(-1)).toMatchObject({ type: 'result', answer: 'allow' });
    expect((await fetch(base + '/attach?sessionId=' + SID, { headers: { authorization: 'Bearer T0K' } })).status).toBe(404);
  });

  it('a run for a branch is keyed by its conversation: health, answer and attach use the card id', async () => {
    const CARD = 'aaaaaaaa-2961-4207-8967-49e1c2a2d302';
    expect(validate({ ...ok(), key: 'nope' }, claudeDir)).toMatch(/key/);
    const r = await post('/chat', { ...ok(), key: CARD });
    const rd = r.body!.getReader(); let got = '';
    while (!got.includes('control_request')) got += new TextDecoder().decode((await rd.read()).value);
    const h = await (await fetch(base + '/health', { headers: { authorization: 'Bearer T0K' } })).json();
    expect(h.running).toEqual([CARD]);
    // its version, so the dashboard can tell a helper started from an older checkout
    expect(h.version).toBe(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version);
    expect((await post('/chat', { ...ok(), key: CARD })).status).toBe(409);
    expect((await post('/answer', { sessionId: SID, requestId: 'R1', allow: true })).status).toBe(404);
    expect((await post('/answer', { sessionId: CARD, requestId: 'R1', allow: true })).status).toBe(200);
    for (;;) { const { done } = await rd.read(); if (done) break; }
    expect(JSON.parse(got.split('\n')[0]).args).toContain(`--resume ${SID}`);
  });

  it('answers only a question that is actually pending', async () => {
    expect((await post('/answer', { sessionId: SID, requestId: 'nope', allow: true })).status).toBe(404);
  });
});

describe('a run that ends by a signal', () => {
  it('is reported (Claude was killed), unless you pressed Stop', async () => {
    const killer = path.join(dir, 'killed-claude.sh');
    fs.writeFileSync(killer, '#!/bin/sh\nread line\nkill -9 $$\n', { mode: 0o755 });
    const b2 = createBridge({ token: 'T0K', claudeDir, bin: killer });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(b2.address() as AddressInfo).port}`;
    const r = await fetch(url + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(ok()) });
    const lines = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
    expect(lines.at(-1)).toMatchObject({ type: 'bridge_error', signal: 'SIGKILL' });
    b2.close();
  });
});

describe('nobody watching', () => {
  it('a run that is working goes on when every connection drops (a long task is never cut off for that)', async () => {
    const slow = path.join(dir, 'slow-claude.mjs');
    fs.writeFileSync(slow, `#!/usr/bin/env node
import readline from 'node:readline';
readline.createInterface({ input: process.stdin }).once('line', () => setTimeout(() => process.stdout.write(JSON.stringify({ type: 'result', result: 'done' }) + '\\n'), 400));
`, { mode: 0o755 });
    const b2 = createBridge({ token: 'T0K', claudeDir, bin: slow, orphanMs: 50 });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(b2.address() as AddressInfo).port}`;
    const ac = new AbortController();
    const r = await fetch(url + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(ok()), signal: ac.signal });
    expect(r.status).toBe(200); ac.abort();
    await new Promise(res => setTimeout(res, 200)); // well past orphanMs: still running
    const h = await (await fetch(url + '/health', { headers: { authorization: 'Bearer T0K' } })).json();
    expect(h.running).toEqual([SID]);
    const att = await fetch(url + `/attach?sessionId=${SID}`, { headers: { authorization: 'Bearer T0K' } });
    expect((await att.text())).toContain('"result":"done"');
    b2.close();
  });

  it('a question left unanswered that long stops the run, and says why', async () => {
    const b2 = createBridge({ token: 'T0K', claudeDir, bin, orphanMs: 150 });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(b2.address() as AddressInfo).port}`;
    const r = await fetch(url + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(ok()) });
    const lines = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
    expect(lines.at(-1)).toMatchObject({ type: 'bridge_error', message: expect.stringMatching(/question .* unanswered/i) });
    expect(lines.filter(l => l.type === 'bridge_error')).toHaveLength(1);
    b2.close();
  });
});

describe('new session', () => {
  const NEW = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
  const nb = (o: object = {}) => ({ ...ok(), sessionId: NEW, new: true, ...o });
  let nsrv: any, nbase: string;
  /** what Claude Code keeps after you accept its trust dialog in a folder */
  const trustIn = (...folders: string[]) => fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'x@y.z' }, projects: Object.fromEntries(folders.map(f => [fs.realpathSync(f), { hasTrustDialogAccepted: true }])) }));
  beforeEach(async () => {
    trustIn(cwd);
    nsrv = createBridge({ token: 'T0K', claudeDir, bin, home: dir, stateDir: path.join(dir, 'state') });
    await new Promise<void>(r => nsrv.listen(0, '127.0.0.1', r));
    nbase = `http://127.0.0.1:${(nsrv.address() as AddressInfo).port}`;
  });
  afterEach(() => nsrv.close());

  it('a folder Claude Code has not been trusted in is refused: headless claude would run its hooks and MCP servers unasked', () => {
    const fresh = path.join(dir, 'cloned'); fs.mkdirSync(fresh);
    expect(validate(nb({ cwd: fresh }), claudeDir, dir)).toBe('folder not trusted');
    expect(validate(nb({ cwd: fresh, trust: true }), claudeDir, dir)).toBeNull(); // you said so in the dashboard
    expect(validate(nb({ cwd: fresh, trust: 'yes' }), claudeDir, dir)).toBe('bad trust');
    // trust is per folder, as its own entry says: not inherited from a parent, not from a "false" entry, not from a broken file
    const sub = path.join(cwd, 'pkg'); fs.mkdirSync(sub);
    expect(folderTrusted(sub, path.join(dir, '.claude.json'))).toBe(false);
    fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ projects: { [fs.realpathSync(fresh)]: { hasTrustDialogAccepted: false } } }));
    expect(folderTrusted(fresh, path.join(dir, '.claude.json'))).toBe(false);
    fs.writeFileSync(path.join(dir, '.claude.json'), '{nope');
    expect(folderTrusted(cwd, path.join(dir, '.claude.json'))).toBe(false);
    expect(folderTrusted(cwd, path.join(dir, '.claude.json'), [fs.realpathSync(cwd)])).toBe(true); // trusted from the dashboard before
  });
  it('trusting a folder from the dashboard is remembered by the bridge (its own file, never ~/.claude.json), so it asks once', async () => {
    const fresh = path.join(dir, 'cloned'); fs.mkdirSync(fresh);
    const before = fs.readFileSync(path.join(dir, '.claude.json'), 'utf8');
    const npost = (b: object) => fetch(nbase + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(b) });
    const stop = (id: string) => fetch(nbase + '/stop', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify({ sessionId: id }) });
    const no = await npost(nb({ cwd: fresh }));
    expect(no.status).toBe(400);
    expect(await no.json()).toEqual({ error: 'folder not trusted' });
    const r = await npost(nb({ cwd: fresh, trust: true }));
    expect(r.status).toBe(200);
    await stop(NEW); await r.body!.cancel();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'state', 'trusted-folders.json'), 'utf8'))).toEqual([fs.realpathSync(fresh)]);
    expect(fs.statSync(path.join(dir, 'state', 'trusted-folders.json')).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(dir, '.claude.json'), 'utf8')).toBe(before);
    const ID2 = '9e30fe47-2961-4207-8967-49e1c2a2d309';
    const again = await npost(nb({ cwd: fresh, sessionId: ID2 }));
    expect(again.status).toBe(200);
    await stop(ID2); await again.body!.cancel();
  });
  it('a new session runs in the checked real folder, not in the name that was sent (a link cannot be swapped after the check)', () => {
    fs.symlinkSync(cwd, path.join(dir, 'alias'));
    expect(realCwd(nb({ cwd: path.join(dir, 'alias') })).cwd).toBe(fs.realpathSync(cwd));
    expect(realCwd(nb({ cwd: path.join(dir, 'gone') })).cwd).toBe(path.join(dir, 'gone')); // validate says why
    expect(realCwd({ ...ok(), cwd: path.join(dir, 'alias') }).cwd).toBe(path.join(dir, 'alias')); // an existing session keeps its recorded folder
  });
  it('a folder inside your home, with no transcript yet for that id', () => {
    expect(validate(nb(), claudeDir, dir)).toBeNull();
    fs.mkdirSync(path.join(claudeDir, 'projects', '-elsewhere'), { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'projects', '-elsewhere', `${NEW}.jsonl`), '');
    expect(validate(nb(), claudeDir, dir)).toBe('session already exists');
  });
  it('refuses your whole home folder, hidden folders (~/.ssh, a/.git) and ~/Library for a new session; browsing home still works', () => {
    expect(validate(nb({ cwd: dir }), claudeDir, dir)).toBe('home folder');
    for (const sub of ['.ssh', path.join('code', '.git'), 'Library', path.join('Library', 'x')]) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true });
      expect(validate(nb({ cwd: path.join(dir, sub) }), claudeDir, dir)).toBe('not a project folder');
    }
    expect(listFolders(undefined, dir)).not.toHaveProperty('error');
  });
  it('a folder with spaces and non-ASCII letters is fine', () => {
    const odd = path.join(dir, 'my prój');
    fs.mkdirSync(odd);
    expect(validate(nb({ cwd: odd, trust: true }), claudeDir, dir)).toBeNull();
  });
  it('refuses a file, a missing folder, a folder outside home and Claude / dashboard folders', () => {
    fs.writeFileSync(path.join(dir, 'f.txt'), '');
    expect(validate(nb({ cwd: path.join(dir, 'f.txt') }), claudeDir, dir)).toBe('not a folder');
    expect(validate(nb({ cwd: path.join(dir, 'gone') }), claudeDir, dir)).toBe('session folder no longer exists');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'av-out-'));
    expect(validate(nb({ cwd: out }), claudeDir, dir)).toBe('folder outside your home');
    for (const sub of ['.claude', path.join('.claude', 'x'), '.agents-view']) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true });
      expect(validate(nb({ cwd: path.join(dir, sub) }), claudeDir, dir)).toBe('not a project folder');
    }
    fs.symlinkSync(out, path.join(dir, 'link'));
    expect(validate(nb({ cwd: path.join(dir, 'link') }), claudeDir, dir)).toBe('folder outside your home');
    fs.rmSync(out, { recursive: true, force: true });
  });
  it('a typed path into a hidden folder or ~/Library is refused too (the listing never shows them)', () => {
    for (const p of [['.ssh', 'keys'], ['Library', 'Mail'], ['code', '.git', 'hooks']]) fs.mkdirSync(path.join(dir, ...p), { recursive: true });
    expect(listFolders(path.join(dir, '.ssh'), dir)).toEqual({ error: 'not a project folder' });
    expect(listFolders(path.join(dir, 'Library'), dir)).toEqual({ error: 'not a project folder' });
    expect(listFolders(path.join(dir, 'code', '.git'), dir)).toEqual({ error: 'not a project folder' });
  });
  it('effort: only Claude Code\'s own levels, passed as --effort; none means the session\'s default', () => {
    for (const e of ['low', 'medium', 'high', 'xhigh', 'max']) {
      expect(validate({ ...ok(), effort: e }, claudeDir)).toBeNull();
      const a = claudeArgs({ ...ok(), effort: e });
      expect(a[a.indexOf('--effort') + 1]).toBe(e);
    }
    expect(validate({ ...ok(), effort: 'ultra; rm -rf /' }, claudeDir)).toBe('bad effort');
    expect(validate({ ...ok(), effort: 3 }, claudeDir)).toBe('bad effort');
    expect(claudeArgs(ok())).not.toContain('--effort');
  });

  it('the answer to a question: Allow keeps the input; your picks for Claude\'s questions go along as answers; Deny says who denied', () => {
    const q = { questions: [{ question: 'Which color?', options: [{ label: 'Red' }, { label: 'Blue' }] }] };
    expect(answerOf(q, { allow: true })).toEqual({ behavior: 'allow', updatedInput: q });
    expect(answerOf(q, { allow: true, answers: { 'Which color?': 'Blue' } })).toEqual({ behavior: 'allow', updatedInput: { ...q, answers: { 'Which color?': 'Blue' } } });
    expect(answerOf(q, { allow: false })).toEqual({ behavior: 'deny', message: 'Denied by the user in Agent Monitor' });
    // only plain text answers, a handful of them
    expect(answerOf(q, { allow: true, answers: { 'Which color?': 7 } })).toBe('bad answers');
    expect(answerOf(q, { allow: true, answers: ['Blue'] })).toBe('bad answers');
    expect(answerOf(q, { allow: true, answers: { a: 'x'.repeat(5001) } })).toBe('bad answers');
    expect(answerOf(q, { allow: true, answers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`q${i}`, 'a'])) })).toBe('bad answers');
  });

  it('pictures: up to 5 png / jpeg / gif / webp, base64, 5 MB each; they go before the text as image blocks', () => {
    const png = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };
    expect(validate({ ...ok(), images: [png] }, claudeDir)).toBeNull();
    expect(userContent({ message: 'look', images: [png] })).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }, { type: 'text', text: 'look' }]);
    expect(userContent({ message: 'plain' })).toBe('plain');
    expect(validate({ ...ok(), images: [{ ...png, mediaType: 'image/svg+xml' }] }, claudeDir)).toBe('bad images');
    expect(validate({ ...ok(), images: [{ ...png, data: 'not base64!' }] }, claudeDir)).toBe('bad images');
    expect(validate({ ...ok(), images: Array(6).fill(png) }, claudeDir)).toBe('bad images');
    expect(validate({ ...ok(), images: [{ ...png, data: 'A'.repeat(7_000_004) }] }, claudeDir)).toBe('bad images');
    expect(validate({ ...ok(), images: 'x' }, claudeDir)).toBe('bad images');
  });

  it('a message with a picture of a few MB gets through (the body limit is not 100 KB)', async () => {
    const big = { mediaType: 'image/png', data: 'A'.repeat(3_000_000) };
    const r = await post('/chat', { ...ok(), images: [big] });
    expect(r.status).toBe(200);
    await r.body!.cancel();
  });

  it('new must be a boolean and never a fork', () => {
    expect(validate(nb({ new: 'yes' }), claudeDir, dir)).toBe('bad new');
    expect(validate(nb({ fork: true }), claudeDir, dir)).toBe('bad fork');
  });
  it('starts claude with --session-id, never --resume', () => {
    const a = claudeArgs(nb());
    expect(a.slice(0, 3)).toEqual(['-p', '--session-id', NEW]);
    expect(a).not.toContain('--resume');
    expect(a).not.toContain('--fork-session');
  });
  it('POST /chat with new: runs in that folder; a second start of the same id is refused', async () => {
    const r = await fetch(nbase + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(nb()) });
    expect(r.status).toBe(200);
    const rd = r.body!.getReader();
    const first = JSON.parse(new TextDecoder().decode((await rd.read()).value).split('\n')[0]!);
    expect(first.args).toContain(`--session-id ${NEW}`);
    expect(fs.realpathSync(first.pwd)).toBe(fs.realpathSync(cwd));
    const again = await fetch(nbase + '/chat', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify(nb()) });
    expect(again.status).toBe(409);
    await fetch(nbase + '/stop', { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify({ sessionId: NEW }) });
    await rd.cancel();
  });
});

describe('folder browser', () => {
  const mk = (...p: string[]) => fs.mkdirSync(path.join(dir, ...p), { recursive: true });
  it('lists the folders inside a folder of your home, sorted, hidden ones left out, git repos marked', () => {
    mk('code', 'beta', '.git'); mk('code', 'Alpha'); mk('code', '.cache'); fs.writeFileSync(path.join(dir, 'code', 'notes.txt'), '');
    const r = listFolders(path.join(dir, 'code'), dir);
    const real = fs.realpathSync(path.join(dir, 'code'));
    expect(r.path).toBe(real);
    expect(r.parent).toBe(fs.realpathSync(dir));
    expect(r.dirs).toEqual([{ name: 'Alpha', path: path.join(real, 'Alpha'), git: false }, { name: 'beta', path: path.join(real, 'beta'), git: true }]);
  });
  it('starts at home, which has no parent to go up to', () => {
    const r = listFolders(undefined, dir);
    expect(r.path).toBe(fs.realpathSync(dir));
    expect(r.parent).toBeNull();
    expect(r.dirs.map((d: { name: string }) => d.name)).toContain('proj');
  });
  it('refuses outside home, Claude / dashboard folders, a relative path, and leaves out a link that leads outside', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'av-out-'));
    expect(listFolders(out, dir)).toEqual({ error: 'folder outside your home' });
    mk('.claude', 'x');
    expect(listFolders(path.join(dir, '.claude'), dir)).toEqual({ error: 'not a project folder' });
    expect(listFolders('code', dir)).toEqual({ error: 'bad path' });
    mk('box'); fs.symlinkSync(out, path.join(dir, 'box', 'escape')); mk('box', 'ok');
    expect(listFolders(path.join(dir, 'box'), dir).dirs.map((d: { name: string }) => d.name)).toEqual(['ok']);
    fs.rmSync(out, { recursive: true, force: true });
  });
  it('of a list of folders, keeps those a new session could start in (gone, outside home, home itself and hidden ones dropped)', () => {
    const home = dir;
    fs.mkdirSync(path.join(home, 'keep')); fs.mkdirSync(path.join(home, '.secret'));
    expect(startableFolders([path.join(home, 'keep'), path.join(home, 'gone'), home, path.join(home, '.secret'), '/etc', 'rel', 42], home)).toEqual([path.join(home, 'keep')]);
    expect(startableFolders('nope', home)).toEqual([]);
  });

  it('POST /folders/startable: token required, browsers refused, at most 200 paths', async () => {
    const b2 = createBridge({ token: 'T0K', claudeDir, bin, home: dir });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(b2.address() as AddressInfo).port}/folders/startable`;
    try {
      expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(401);
      expect((await fetch(url, { method: 'POST', headers: { authorization: 'Bearer T0K', origin: 'http://x' }, body: '{}' })).status).toBe(403);
      const r = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify({ paths: [cwd, path.join(dir, 'gone')] }) });
      expect(await r.json()).toEqual({ paths: [cwd], trust: { [cwd]: 'none' } });
      expect((await fetch(url, { method: 'POST', headers: { authorization: 'Bearer T0K' }, body: JSON.stringify({ paths: Array(201).fill(cwd) }) })).status).toBe(400);
    } finally { b2.close(); }
  });

  it('GET /folders: token required, browsers refused', async () => {
    const b2 = createBridge({ token: 'T0K', claudeDir, bin, home: dir });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    const u = `http://127.0.0.1:${(b2.address() as AddressInfo).port}/folders?path=${encodeURIComponent(path.join(dir, 'proj'))}`;
    expect((await fetch(u)).status).toBe(401);
    expect((await fetch(u, { headers: { authorization: 'Bearer T0K', origin: 'http://localhost:7420' } })).status).toBe(403);
    const r = await fetch(u, { headers: { authorization: 'Bearer T0K' } });
    expect(r.status).toBe(200);
    expect((await r.json()).path).toBe(fs.realpathSync(path.join(dir, 'proj')));
    const bad = await fetch(`http://127.0.0.1:${(b2.address() as AddressInfo).port}/folders?path=%2Fetc`, { headers: { authorization: 'Bearer T0K' } });
    expect(bad.status).toBe(400);
    b2.close();
  });
});

describe('git changes (read-only, for the side panel)', () => {
  // @ts-expect-error plain ESM helper without types
  const load = () => import('../../helper/bridge.mjs') as Promise<{ gitChanges: (cwd: string, home: string) => Promise<any> }>;
  const sh = (cwd: string, ...args: string[]) => require('node:child_process').execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  let home: string, repo: string;
  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'av-git-')));
    repo = path.join(home, 'proj'); fs.mkdirSync(repo);
    sh(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    sh(repo, 'add', '.'); sh(repo, 'commit', '-qm', 'init');
  });

  it('lists changed, staged and new files with their counts, and the diff against HEAD', async () => {
    const { gitChanges } = await load();
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\nTWO\nthree\n');
    fs.writeFileSync(path.join(repo, 'new.txt'), 'x\n');
    const r = await gitChanges(repo, home);
    expect(r.branch).toBe('main');
    expect(r.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'a.txt', status: 'M', added: 2, removed: 1 }),
      expect.objectContaining({ path: 'new.txt', status: '?' }),
    ]));
    expect(r.diff).toContain('+TWO');
    expect(r.diff).toContain('-two');
  });

  it('a clean repo has no files; a folder that is no repo says so', async () => {
    const { gitChanges } = await load();
    expect((await gitChanges(repo, home)).files).toEqual([]);
    const plain = path.join(home, 'plain'); fs.mkdirSync(plain);
    expect(await gitChanges(plain, home)).toEqual({ error: 'not a git repository' });
  });

  it('only folders inside your home (not ~/.claude, not elsewhere)', async () => {
    const { gitChanges } = await load();
    expect((await gitChanges('/etc', home)).error).toMatch(/outside your home/);
    fs.mkdirSync(path.join(home, '.claude'));
    expect((await gitChanges(path.join(home, '.claude'), home)).error).toMatch(/not a project folder/);
  });

  it('never runs a command the repository configures (fsmonitor, external diff)', async () => {
    const { gitChanges } = await load();
    const flag = path.join(home, 'ran');
    sh(repo, 'config', 'core.fsmonitor', `touch ${flag}; false`);
    sh(repo, 'config', 'diff.external', `sh -c 'touch ${flag}'`);
    sh(repo, 'config', 'filter.evil.clean', `sh -c 'touch ${flag}; cat'`);
    sh(repo, 'config', 'filter.evil.required', 'true');
    fs.writeFileSync(path.join(repo, '.gitattributes'), 'a.txt filter=evil\n');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
    const r = await gitChanges(repo, home);
    expect(r.files.map((f: { path: string }) => f.path)).toContain('a.txt');
    expect(fs.existsSync(flag)).toBe(false);
  });

  it('a huge diff is cut, and says so', async () => {
    const { gitChanges } = await load();
    fs.writeFileSync(path.join(repo, 'a.txt'), 'line\n'.repeat(200_000));
    const r = await gitChanges(repo, home);
    expect(r.truncated).toBe(true);
    expect(r.diff.length).toBeLessThanOrEqual(400_100);
    expect(r.diff.endsWith('\n')).toBe(true); // cut between lines, never mid-line
  });

  it('never your home folder itself, nor a repository whose top is your home (a dotfiles repo would list everything)', async () => {
    const { gitChanges } = await load();
    expect((await gitChanges(home, home)).error).toBeTruthy();
    sh(home, 'init', '-q', '-b', 'main');
    const sub = path.join(home, 'notes'); fs.mkdirSync(sub);
    expect((await gitChanges(sub, home)).error).toBeTruthy();
  });

  it('does not go into submodules (their config is not read, their files not listed)', async () => {
    const { gitChanges } = await load();
    const other = path.join(home, 'lib'); fs.mkdirSync(other);
    sh(other, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(other, 'l.txt'), 'l\n'); sh(other, 'add', '.'); sh(other, 'commit', '-qm', 'l');
    sh(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', other, 'lib'); sh(repo, 'commit', '-qm', 'sub');
    fs.writeFileSync(path.join(repo, 'lib', 'l.txt'), 'changed\n');
    const flag = path.join(home, 'ran');
    sh(path.join(repo, 'lib'), 'config', 'core.fsmonitor', `touch ${flag}; false`);
    const r = await gitChanges(repo, home);
    expect(r.error).toBeUndefined();
    expect(r.files.map((f: { path: string }) => f.path)).not.toContain('lib');
    expect(fs.existsSync(flag)).toBe(false);
  });
});

describe('POST /git/changes', () => {
  it('needs the token and a folder', async () => {
    expect((await post('/git/changes', {}, {})).status).toBe(401);
    expect((await post('/git/changes', {})).status).toBe(400);
    expect((await post('/git/changes', { cwd: '/etc' })).status).toBe(400);
  });
});

describe('POST /permission (Allow / Deny for a terminal prompt, via the hook)', () => {
  let st: string, b2: any, b2base: string;
  const S2 = '3b303fe4-9066-4cd8-854c-b4d9e7819160', ID = 'a'.repeat(32);
  beforeEach(async () => {
    st = fs.mkdtempSync(path.join(os.tmpdir(), 'av-perm-'));
    fs.mkdirSync(path.join(st, 'hooks'));
    b2 = createBridge({ token: 'T0K', stateDir: st });
    await new Promise<void>(r => b2.listen(0, '127.0.0.1', r));
    b2base = `http://127.0.0.1:${(b2.address() as AddressInfo).port}`;
  });
  afterEach(() => b2.close());
  const ask = (o: object) => fs.writeFileSync(path.join(st, 'hooks', `${S2}.json`), JSON.stringify({ ask: { tool: 'Bash', target: 'rm x', ts: Date.now(), ...o } }));
  const send = (body: object) => fetch(`${b2base}/permission`, { method: 'POST', headers: { authorization: 'Bearer T0K', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const decision = () => JSON.parse(fs.readFileSync(path.join(st, 'decisions', `${S2}.json`), 'utf8'));

  it('writes the one answer for the waiting prompt, privately', async () => {
    ask({ id: ID, until: Date.now() + 60_000 });
    expect((await send({ sessionId: S2, id: ID, allow: true })).status).toBe(200);
    expect(decision()).toEqual({ id: ID, behavior: 'allow' });
    expect(fs.statSync(path.join(st, 'decisions', `${S2}.json`)).mode & 0o777).toBe(0o600);
    expect((await send({ sessionId: S2, id: ID, allow: false })).status).toBe(200);
    expect(decision().behavior).toBe('deny');
  });
  it('answering terminal prompts from the dashboard is off until turned on (approvals.on); health says which', async () => {
    const health = async () => (await (await fetch(`${b2base}/health`, { headers: { authorization: 'Bearer T0K' } })).json()).approvals;
    expect(await health()).toBe(false);
    const set = (on: unknown) => fetch(`${b2base}/approvals`, { method: 'POST', headers: { authorization: 'Bearer T0K', 'content-type': 'application/json' }, body: JSON.stringify({ on }) });
    expect((await set(true)).status).toBe(200);
    expect(fs.existsSync(path.join(st, 'approvals.on'))).toBe(true);
    expect(await health()).toBe(true);
    expect((await set(false)).status).toBe(200);
    expect(await health()).toBe(false);
    // turned off on purpose: remembered, so the default never turns it back on
    expect(fs.existsSync(path.join(st, 'approvals.off'))).toBe(true);
    expect((await set(true)).status).toBe(200);
    expect(fs.existsSync(path.join(st, 'approvals.off'))).toBe(false);
    expect((await set('no')).status).toBe(400);
  });
  it('on by default: a bridge start turns answering on unless you turned it off', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'av-appr-'));
    approvalsDefault(d);
    expect(fs.existsSync(path.join(d, 'approvals.on'))).toBe(true);
    fs.rmSync(path.join(d, 'approvals.on')); fs.writeFileSync(path.join(d, 'approvals.off'), '');
    approvalsDefault(d);
    expect(fs.existsSync(path.join(d, 'approvals.on'))).toBe(false);
  });
  it('refuses a prompt that is not waiting (another id, expired, none) and bad input', async () => {
    ask({ id: ID, until: Date.now() - 1 });
    expect((await send({ sessionId: S2, id: ID, allow: true })).status).toBe(409);
    ask({ id: 'b'.repeat(32), until: Date.now() + 60_000 });
    expect((await send({ sessionId: S2, id: ID, allow: true })).status).toBe(409);
    expect((await send({ sessionId: '../x', id: ID, allow: true })).status).toBe(400);
    expect((await send({ sessionId: S2, id: 'zz', allow: true })).status).toBe(400);
    expect((await send({ sessionId: S2, id: ID, allow: 'yes' })).status).toBe(400);
    expect(fs.existsSync(path.join(st, 'decisions'))).toBe(false);
  });
  it('passes the picks for a question on to the hook (by question order, plain text only)', async () => {
    ask({ id: ID, until: Date.now() + 60_000 });
    expect((await send({ sessionId: S2, id: ID, allow: true, answers: ['Blue', 'S, L'] })).status).toBe(200);
    expect(decision()).toEqual({ id: ID, behavior: 'allow', answers: ['Blue', 'S, L'] });
    for (const answers of ['Blue', [1], ['a', 'b', 'c', 'd', 'e'], ['x'.repeat(1001)]]) expect((await send({ sessionId: S2, id: ID, allow: true, answers })).status).toBe(400);
    expect((await send({ sessionId: S2, id: ID, allow: false, answers: ['Blue'] })).status).toBe(400); // a skip carries no picks
  });
});

describe('stopTerminal (Stop session: Ctrl+C for a session open in a terminal or in the background)', () => {
  const S = '7052d3d0-e51d-444b-b9db-008f57d0d856';
  let cd: string;
  beforeEach(() => { cd = fs.mkdtempSync(path.join(os.tmpdir(), 'av-stop-')); fs.mkdirSync(path.join(cd, 'sessions')); });
  const reg = (pid: number, o: object = {}) => fs.writeFileSync(path.join(cd, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: S, kind: 'interactive', procStart: 'Sun Dec  6 06:04:08 2026', ...o }));
  const ps = (args = 'claude --resume x', start = 'Sun Dec  6 06:04:08 2026') => (pid: number) => (pid === 4242 ? { args, start } : null);
  it('Claude Code run by its full path or through node counts as claude', () => {
    reg(4242);
    for (const args of ['/opt/homebrew/bin/claude --resume x', 'node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js', 'claude bg-spare --bg-spare /tmp/x.sock'])
      expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(args), kill: () => {} }).code).toBe(200);
  });
  it('sends Ctrl+C (SIGINT) to the very process the registry lists for that session', () => {
    reg(4242);
    const kill: [number, string][] = [];
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill: (p: number, sig: string) => kill.push([p, sig]) })).toEqual({ code: 200 });
    expect(kill).toEqual([[4242, 'SIGINT']]);
  });
  it('with a pid (Write into this session): only that process, even when a newer background entry of the session exists', () => {
    reg(4242, { updatedAt: 1 }); reg(5151, { kind: 'bg', updatedAt: 9 });
    const kill: number[] = [];
    const both = (pid: number) => (pid === 4242 || pid === 5151 ? { args: 'claude', start: 'Sun Dec  6 06:04:08 2026' } : null);
    expect(stopTerminal({ sessionId: S, pid: 4242 }, { claudeDir: cd, ps: both, kill: (p: number) => { kill.push(p); } }).code).toBe(200);
    expect(kill).toEqual([4242]);
    expect(stopTerminal({ sessionId: S, pid: 999 }, { claudeDir: cd, ps: both, kill: (p: number) => { kill.push(p); } }).code).toBe(404);
    expect(kill).toEqual([4242]);
  });
  it('Linux: procStart is the start time in clock ticks since boot (/proc/<pid>/stat field 22), compared as such', () => {
    reg(4242, { procStart: '169489' });
    const killed: number[] = [];
    const kill = (p: number) => { killed.push(p); };
    const linux = (ticks: string | undefined) => (pid: number) => (pid === 4242 ? { args: 'claude', start: 'Sun Dec  6 20:24:17 2026', ...(ticks ? { ticks } : {}) } : null);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: linux('169490'), kill }).code).toBe(409); // a reused pid
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: linux(undefined), kill }).code).toBe(409); // no ticks to compare
    expect(killed).toEqual([]);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: linux('169489'), kill }).code).toBe(200);
    expect(killed).toEqual([4242]);
  });
  it('refuses anything else: no entry, odd kind, pid 1, a reused pid (other start or not claude), bad id', () => {
    const killed: number[] = [];
    const kill = (p: number) => { killed.push(p); }; // a throwing kill would hide a signal sent (stopTerminal reports it as 409)
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill }).code).toBe(404);
    reg(4242, { kind: 'sdk' });
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill }).code).toBe(404);
    reg(4242);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps('vim notes'), kill }).code).toBe(409);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps('claude', 'Mon Dec  7 01:00:00 2026'), kill }).code).toBe(409);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: () => null, kill }).code).toBe(409); // gone already
    // claude only as the program itself, not as a word in an argument (an MCP server under ~/.claude)
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps('node /Users/me/.claude/plugins/x/server.js'), kill }).code).toBe(409);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps('python -m claude'), kill }).code).toBe(409);
    // no start time to compare (missing or in another format): never signalled
    reg(4242, { procStart: undefined });
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill }).code).toBe(409);
    reg(4242, { procStart: '2026-12-06T06:04:08Z' });
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill }).code).toBe(409);
    fs.rmSync(path.join(cd, 'sessions', '4242.json')); reg(1);
    expect(stopTerminal({ sessionId: S }, { claudeDir: cd, ps: ps(), kill }).code).toBe(404);
    expect(stopTerminal({ sessionId: '../x' }, { claudeDir: cd, ps: ps(), kill }).code).toBe(400);
    expect(killed).toEqual([]);
  });
});

describe('procTicks (Linux: a process start time from /proc/<pid>/stat)', () => {
  it('reads field 22, also when the command name holds spaces and parentheses', () => {
    const rest = 'S 13497 19897 13497 34816 19897 4194560 1 2 3 4 5 6 7 8 20 0 12 0 169489 1000 200';
    expect(procTicks(19897, () => `19897 (claude) ${rest}`)).toBe('169489');
    expect(procTicks(19897, () => `19897 (my (odd) name) ${rest}`)).toBe('169489');
    expect(procTicks(19897, () => { throw new Error('ENOENT'); })).toBeUndefined(); // macOS, or gone
    expect(procTicks(19897, () => '19897 (x) S 1')).toBeUndefined();
  });
  it.runIf(process.platform === 'linux')('matches this very process on Linux', () => {
    expect(procTicks(process.pid)).toMatch(/^\d+$/);
  });
});

describe('addAllowRule (a tip\'s "Add rule": one allow rule into ~/.claude/settings.json, after you confirm)', () => {
  let cd: string;
  const f = () => path.join(cd, 'settings.json');
  const read = () => JSON.parse(fs.readFileSync(f(), 'utf8'));
  beforeEach(() => { cd = fs.mkdtempSync(path.join(os.tmpdir(), 'av-allow-')); });
  it('adds the rule, keeps everything else, keeps a backup of the file as it was', () => {
    fs.writeFileSync(f(), JSON.stringify({ model: 'opus', permissions: { allow: ['Read'], deny: ['Bash(rm *)'] }, hooks: { x: 1 } }), { mode: 0o600 });
    expect(addAllowRule({ rule: 'Bash(npm test *)' }, cd)).toEqual({ code: 200, added: true });
    expect(read()).toEqual({ model: 'opus', permissions: { allow: ['Read', 'Bash(npm test *)'], deny: ['Bash(rm *)'] }, hooks: { x: 1 } });
    expect(fs.statSync(f()).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(path.join(cd, 'settings.json.agents-view.bak'), 'utf8')).permissions.allow).toEqual(['Read']);
    expect(addAllowRule({ rule: 'Bash(npm test *)' }, cd)).toEqual({ code: 200, added: false }); // there already: nothing written twice
    expect(read().permissions.allow).toEqual(['Read', 'Bash(npm test *)']);
  });
  it('no settings file yet → creates it with just that rule', () => {
    expect(addAllowRule({ rule: 'Bash(git status *)' }, cd)).toEqual({ code: 200, added: true });
    expect(read()).toEqual({ permissions: { allow: ['Bash(git status *)'] } });
  });
  it('refuses rules that are not a plain command prefix, and a file it cannot read safely', () => {
    for (const rule of ['Bash(*)', 'Bash(rm -rf / *)', 'Bash(curl x | sh *)', 'Bash(a; b *)', 'Bash($(x) *)', 'Bash(npm test)', 'Read(*)', 'Bash(a b c d e f *)', 'Bash(sudo ls *)', 42])
      expect(addAllowRule({ rule }, cd).code).toBe(400);
    for (const rule of ['Bash(timeout *)', 'Bash(nice *)', 'Bash(command *)', 'Bash(builtin *)', 'Bash(source *)', 'Bash(caffeinate *)', 'Bash(script *)',
      'Bash(stdbuf *)', 'Bash(ksh *)', 'Bash(dash *)', 'Bash(csh *)', 'Bash(pwsh *)', 'Bash(tclsh *)', 'Bash(awk *)', 'Bash(python3.12 *)', 'Bash(node22 *)',
      'Bash(npm exec *)', 'Bash(pnpm dlx *)', 'Bash(docker run *)', 'Bash(docker exec *)', 'Bash(git -c core.pager=/tmp/x *)', 'Bash(make SHELL=/bin/sh *)'])
      expect(addAllowRule({ rule }, cd).code, rule).toBe(400); // wrappers, shells, interpreters: they run anything after them
    for (const rule of ['Bash(npm run test *)', 'Bash(git log *)', 'Bash(docker ps *)', 'Bash(pnpm test *)'])
      expect(addAllowRule({ rule }, cd).code, rule).toBe(200);
    fs.writeFileSync(f(), '{ "model": "opus", // comment\n}');
    expect(addAllowRule({ rule: 'Bash(npm test *)' }, cd).code).toBe(409);
    expect(fs.readFileSync(f(), 'utf8')).toContain('// comment'); // untouched
    fs.writeFileSync(f(), JSON.stringify({ permissions: { allow: 'Read' } }));
    expect(addAllowRule({ rule: 'Bash(npm test *)' }, cd).code).toBe(409);
  });
});

describe('session names (Claude Code\'s own: --name for a new session, a custom-title line later)', () => {
  it('a new session can start with a name (claude --name); plain text only', () => {
    const NEW = { new: true, sessionId: '11111111-2222-4333-8444-555555555555', cwd: '/x', mode: 'ask', message: 'hi' };
    expect(claudeArgs({ ...NEW, name: 'Fix login' })).toEqual(expect.arrayContaining(['--name', 'Fix login']));
    expect(claudeArgs(NEW)).not.toContain('--name');
    expect(claudeArgs({ ...NEW, sessionId: SID, new: false, name: 'x' })).not.toContain('--name'); // a resume never renames by itself
    for (const name of ['', '   ', 'a\nb', 'x'.repeat(81), 5, '--permission-mode', '-x']) expect(validate({ ...NEW, name }, claudeDir)).toBe('bad name');
    for (const model of ['--dangerously-skip-permissions', '-x']) expect(validate({ ...NEW, model }, claudeDir)).toBe('bad model');
  });
  let cd: string, f: string;
  const S = '7052d3d0-e51d-444b-b9db-008f57d0d856';
  beforeEach(() => {
    cd = fs.mkdtempSync(path.join(os.tmpdir(), 'av-ren-'));
    fs.mkdirSync(path.join(cd, 'projects', '-w-app'), { recursive: true }); fs.mkdirSync(path.join(cd, 'sessions'));
    f = path.join(cd, 'projects', '-w-app', `${S}.jsonl`);
    fs.writeFileSync(f, '{"type":"user"}'); // no newline at the end
  });
  it('renames a closed session the way /rename does: one custom-title line appended', () => {
    expect(renameSession({ sessionId: S, name: '  Fix login bug ' }, { claudeDir: cd })).toEqual({ code: 200 });
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    expect(lines[0]).toBe('{"type":"user"}');
    expect(JSON.parse(lines[1])).toEqual({ type: 'custom-title', customTitle: 'Fix login bug', sessionId: S });
    expect(lines[2]).toBe('');
  });
  it('not while a reply runs or while it is open in a terminal (its process would put its own name back); bad input refused', () => {
    expect(renameSession({ sessionId: S, name: 'x' }, { claudeDir: cd, running: new Set([S]) }).code).toBe(409);
    fs.writeFileSync(path.join(cd, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: S, kind: 'interactive' }));
    const r = renameSession({ sessionId: S, name: 'x' }, { claudeDir: cd });
    expect(r).toMatchObject({ code: 409, open: true });
    fs.rmSync(path.join(cd, 'sessions', `${process.pid}.json`));
    fs.writeFileSync(path.join(cd, 'sessions', '999999.json'), JSON.stringify({ pid: 999999, sessionId: S, kind: 'interactive' })); // a stale entry: no such process
    expect(renameSession({ sessionId: S, name: 'ok' }, { claudeDir: cd }).code).toBe(200);
    expect(renameSession({ sessionId: S, name: 'a\u0007b' }, { claudeDir: cd }).code).toBe(400);
    expect(renameSession({ sessionId: '../x', name: 'a' }, { claudeDir: cd }).code).toBe(400);
    expect(renameSession({ sessionId: '11111111-2222-4333-8444-555555555555', name: 'a' }, { claudeDir: cd }).code).toBe(404);
  });
});

describe('background sessions (claude --bg): the dashboard starts real Claude Code sessions', () => {
  let home: string, cd: string, proj: string;
  const FULL = 'abcdef12-3456-4789-8abc-def012345678';
  const reg = (pid: number, o: object) => fs.writeFileSync(path.join(cd, 'sessions', `${pid}.json`), JSON.stringify({ pid, kind: 'bg', status: 'idle', ...o }));
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-bg-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj');
    fs.mkdirSync(proj); fs.mkdirSync(path.join(cd, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ projects: { [fs.realpathSync(proj)]: { hasTrustDialogAccepted: true } } }));
  });
  /** a fake `claude`: --bg prints the attach line and lists the session in the registry; stop takes it out */
  const fake = (o: { id?: string; fail?: string } = {}) => {
    const calls: { args: string[]; cwd: string }[] = [];
    const run = async (args: string[], cwd: string) => {
      calls.push({ args, cwd });
      if (args[0] === 'rm') { fs.rmSync(path.join(cd, 'jobs', args[1]), { recursive: true, force: true }); return { code: 0, out: 'removed', err: '' }; }
      if (args[0] === 'stop') { for (const n of fs.readdirSync(path.join(cd, 'sessions'))) fs.rmSync(path.join(cd, 'sessions', n)); return { code: 0, out: 'stopped', err: '' }; }
      if (o.fail) return { code: 1, out: '', err: o.fail };
      const id = o.id ?? FULL;
      reg(process.pid, { sessionId: id, cwd });
      return { code: 0, out: `Started in the background.\n  claude attach ${id.slice(0, 8)}    open in this terminal\n`, err: '' };
    };
    return { run, calls };
  };
  /** Claude Code's job record of a background session (claude agents lists it; --resume then makes a copy unless it is removed) */
  const job = (short: string, o: object = { bgIsolation: 'none' }) => { fs.mkdirSync(path.join(cd, 'jobs', short), { recursive: true }); fs.writeFileSync(path.join(cd, 'jobs', short, 'state.json'), JSON.stringify({ state: 'done', ...o })); };
  const START = () => ({ cwd: proj, message: '--do the thing', model: 'claude-haiku-5-5', mode: 'ask', name: 'Fix login' });

  it('start: claude --bg in the folder, with name / model / mode, the task after -- ; answers the full session id', async () => {
    const f = fake();
    const r = await bgStart(START(), { claudeDir: cd, home, run: f.run });
    expect(r).toEqual({ code: 200, sessionId: FULL });
    expect(f.calls[0].cwd).toBe(fs.realpathSync(proj));
    expect(f.calls[0].args).toEqual(['--bg', '--name', 'Fix login', '--model', 'claude-haiku-5-5', '--permission-mode', 'manual', '--', '--do the thing']);
    expect(f.calls[0].args.join(' ')).not.toMatch(/bypass/);
  });
  it('start: only in a folder Claude Code itself trusts (a background session cannot ask); bad input refused; Claude\'s own refusal passed on', async () => {
    const f = fake();
    fs.writeFileSync(path.join(home, '.claude.json'), '{}');
    expect(await bgStart(START(), { claudeDir: cd, home, run: f.run })).toMatchObject({ code: 400, error: 'folder not trusted by Claude Code' });
    expect(f.calls).toEqual([]);
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ projects: { [fs.realpathSync(proj)]: { hasTrustDialogAccepted: true } } }));
    for (const bad of [{ mode: 'bypassPermissions' }, { message: ' ' }, { model: 'x y' }, { name: 'a\nb' }, { cwd: '/etc' }])
      expect((await bgStart({ ...START(), ...bad }, { claudeDir: cd, home, run: f.run })).code).toBe(400);
    expect((await bgStart(START(), { claudeDir: cd, home, run: fake({ fail: 'Workspace not trusted. Run claude once' }).run }))).toMatchObject({ code: 502, error: expect.stringMatching(/Workspace not trusted/) });
  });
  it('start: Claude Code printed its attach line but has not listed the session yet — the short id is answered (it is starting), never an error', async () => {
    // the session usually runs: an error here made people press Start again and get a second one
    const run = async () => ({ code: 0, out: '  claude attach abcdef12    open in this terminal\n', err: '' });
    expect(await bgStart(START(), { claudeDir: cd, home, run, waitMs: 50 })).toEqual({ code: 200, shortId: 'abcdef12' });
  });
  const transcript = (sid: string) => { fs.mkdirSync(path.join(cd, 'projects', encodeCwd(proj)), { recursive: true }); fs.writeFileSync(path.join(cd, 'projects', encodeCwd(proj), `${sid}.jsonl`), ''); };
  it('a message to an idle background session: stop it and take it off Claude Code\'s list (else it starts a copy), then continue it under the same id', async () => {
    transcript(FULL); reg(process.pid, { sessionId: FULL, cwd: proj }); job('abcdef12', { bgIsolation: 'none', respawnFlags: ['--name', 'Fix login', '--model', 'x'] });
    const f = fake();
    const r = await bgMessage({ sessionId: FULL, cwd: proj, message: 'next step', mode: 'edits' }, { claudeDir: cd, run: f.run, waitMs: 2000 });
    expect(r).toEqual({ code: 200, sessionId: FULL, copy: false });
    expect(f.calls.map(c => c.args.slice(0, 2).join(' '))).toEqual(['stop abcdef12', 'rm abcdef12', `--resume ${FULL}`]);
    // its name goes with it (taken off the list, Claude Code would name it anew)
    expect(f.calls[2].args).toEqual(['--resume', FULL, '--bg', '--name', 'Fix login', '--permission-mode', 'acceptEdits', '--', 'next step']);
  });
  it('a finished background session is taken off the list first too; one in its own worktree never is (rm would delete the worktree): Claude Code copies it', async () => {
    transcript(FULL); job('abcdef12', {});
    const f = fake();
    await bgMessage({ sessionId: FULL, cwd: proj, message: 'go' }, { claudeDir: cd, run: f.run });
    expect(f.calls.map(c => c.args[0])).toEqual(['rm', '--resume']);
    for (const n of fs.readdirSync(path.join(cd, 'sessions'))) fs.rmSync(path.join(cd, 'sessions', n)); // it finished again
    job('abcdef12', { bgIsolation: 'worktree' });
    const g = fake();
    await bgMessage({ sessionId: FULL, cwd: proj, message: 'go' }, { claudeDir: cd, run: g.run });
    expect(g.calls.map(c => c.args[0])).toEqual(['--resume']);
  });
  it('a session open in a terminal is never taken off the list (even with an old job record): Claude Code copies it', async () => {
    transcript(FULL); job('abcdef12', {});
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const COPY = '99999999-1111-4222-8333-444444444444';
    const f = fake({ id: COPY });
    expect(await bgMessage({ sessionId: FULL, cwd: proj, message: 'x' }, { claudeDir: cd, run: f.run })).toEqual({ code: 200, sessionId: COPY, copy: true });
    expect(f.calls.map(c => c.args[0])).toEqual(['--resume']);
    expect(fs.existsSync(path.join(cd, 'jobs', 'abcdef12'))).toBe(true);
  });
  it('takeOver (Write into this session): Claude Code in the terminal is closed with one Ctrl+C, then the same session continues — no copy', async () => {
    transcript(FULL);
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const stops: string[] = [];
    // the terminal's Claude Code exits on Ctrl+C: its registry entry goes away
    const stop = (b: { sessionId: string }) => { stops.push(b.sessionId); for (const n of fs.readdirSync(path.join(cd, 'sessions'))) fs.rmSync(path.join(cd, 'sessions', n)); return { code: 200 }; };
    const f = fake();
    expect(await bgMessage({ sessionId: FULL, cwd: proj, message: 'go on', takeOver: true }, { claudeDir: cd, run: f.run, stop, waitMs: 2000 })).toEqual({ code: 200, sessionId: FULL, copy: false });
    expect(stops).toEqual([FULL]);
    expect(f.calls.map(c => c.args[0])).toEqual(['--resume']);
  });
  it('takeOver refused when the terminal would not close, when it is busy, or open in two terminals — nothing is sent', async () => {
    transcript(FULL);
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const f = fake();
    const r = await bgMessage({ sessionId: FULL, cwd: proj, message: 'x', takeOver: true }, { claudeDir: cd, run: f.run, stop: () => ({ code: 200 }), waitMs: 300 });
    expect(r).toMatchObject({ code: 409, error: expect.stringMatching(/did not close/) });
    expect((await bgMessage({ sessionId: FULL, cwd: proj, message: 'x', takeOver: true }, { claudeDir: cd, run: f.run, stop: () => ({ code: 409, error: 'that process is not Claude Code any more' }) }))).toMatchObject({ code: 409, error: 'that process is not Claude Code any more' });
    reg(process.ppid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const stops: string[] = [];
    const count = (b: { sessionId: string }) => { stops.push(b.sessionId); return { code: 200 }; };
    expect((await bgMessage({ sessionId: FULL, cwd: proj, message: 'x', takeOver: true }, { claudeDir: cd, run: f.run, stop: count }))).toMatchObject({ code: 409, error: expect.stringMatching(/more than one terminal/) });
    fs.rmSync(path.join(cd, 'sessions', `${process.ppid}.json`));
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive', status: 'busy' });
    expect((await bgMessage({ sessionId: FULL, cwd: proj, message: 'x', takeOver: true }, { claudeDir: cd, run: f.run, stop: count })).code).toBe(409);
    expect(stops).toEqual([]);
    expect(f.calls).toEqual([]);
    expect((await bgMessage({ sessionId: FULL, cwd: proj, message: 'x', takeOver: 'yes' }, { claudeDir: cd, run: f.run })).code).toBe(400);
  });
  it('taken off the list but the resume failed: the error says so and how to continue it', async () => {
    transcript(FULL); job('abcdef12', {});
    const r = await bgMessage({ sessionId: FULL, cwd: proj, message: 'x' }, { claudeDir: cd, run: fake({ fail: 'Not logged in' }).run });
    expect(r.code).not.toBe(200);
    expect(r.error).toMatch(/off Claude Code's list.*claude --resume abcdef12/);
  });
  it('a closed session continues in the background too (no stop); a busy one is refused; a copy says so', async () => {
    transcript(FULL);
    const f = fake();
    expect(await bgMessage({ sessionId: FULL, cwd: proj, message: 'go on' }, { claudeDir: cd, run: f.run })).toEqual({ code: 200, sessionId: FULL, copy: false });
    expect(f.calls.map(c => c.args[0])).toEqual(['--resume']);
    reg(process.pid, { sessionId: FULL, cwd: proj, status: 'busy' });
    expect((await bgMessage({ sessionId: FULL, cwd: proj, message: 'x' }, { claudeDir: cd, run: f.run })).code).toBe(409);
    // open in a terminal: Claude Code continues it in a copy (its terminal keeps the original)
    for (const n of fs.readdirSync(path.join(cd, 'sessions'))) fs.rmSync(path.join(cd, 'sessions', n));
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const COPY = '99999999-1111-4222-8333-444444444444';
    const g = fake({ id: COPY });
    expect(await bgMessage({ sessionId: FULL, cwd: proj, message: 'x' }, { claudeDir: cd, run: g.run })).toEqual({ code: 200, sessionId: COPY, copy: true });
    expect(g.calls.map(c => c.args[0])).toEqual(['--resume']); // never stops a terminal session
    expect((await bgMessage({ sessionId: '../x', cwd: proj, message: 'x' }, { claudeDir: cd, run: g.run })).code).toBe(400);
    expect((await bgMessage({ sessionId: FULL, cwd: '/nope', message: 'x' }, { claudeDir: cd, run: g.run })).code).toBe(404);
  });
  it('Remote Control: a new session starts with --remote-control before the task', async () => {
    const f = fake();
    expect(await bgStart({ ...START(), remote: true }, { claudeDir: cd, home, run: f.run })).toEqual({ code: 200, sessionId: FULL });
    expect(f.calls[0].args).toEqual(['--bg', '--name', 'Fix login', '--model', 'claude-haiku-5-5', '--permission-mode', 'manual', '--remote-control', '--', '--do the thing']);
    expect((await bgStart({ ...START(), remote: 'yes' }, { claudeDir: cd, home, run: f.run })).code).toBe(400);
  });
  it('Remote Control on an idle background session: stop, take it off the list, continue it with --remote-control and no message', async () => {
    transcript(FULL); reg(process.pid, { sessionId: FULL, cwd: proj }); job('abcdef12', { bgIsolation: 'none', respawnFlags: ['--name', 'Fix login'] });
    const f = fake();
    expect(await bgRemote({ sessionId: FULL, cwd: proj }, { claudeDir: cd, home, run: f.run, waitMs: 2000 })).toEqual({ code: 200, sessionId: FULL, copy: false });
    expect(f.calls.map(c => c.args[0])).toEqual(['stop', 'rm', '--resume']);
    expect(f.calls[2].args).toEqual(['--resume', FULL, '--bg', '--name', 'Fix login', '--remote-control']);
  });
  it('Remote Control: an already connected session is left as it is; busy, open in a terminal or an untrusted folder are refused and nothing runs', async () => {
    transcript(FULL);
    reg(process.pid, { sessionId: FULL, cwd: proj, bridgeSessionId: 'session_01ABCDEFGH' });
    const f = fake();
    expect(await bgRemote({ sessionId: FULL, cwd: proj }, { claudeDir: cd, home, run: f.run })).toEqual({ code: 200, sessionId: FULL, already: true });
    reg(process.pid, { sessionId: FULL, cwd: proj, status: 'busy' });
    expect((await bgRemote({ sessionId: FULL, cwd: proj }, { claudeDir: cd, home, run: f.run })).code).toBe(409);
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    expect(await bgRemote({ sessionId: FULL, cwd: proj }, { claudeDir: cd, home, run: f.run })).toMatchObject({ code: 409, terminal: true });
    fs.rmSync(path.join(cd, 'sessions', `${process.pid}.json`));
    fs.writeFileSync(path.join(home, '.claude.json'), '{}');
    expect(await bgRemote({ sessionId: FULL, cwd: proj }, { claudeDir: cd, home, run: f.run })).toMatchObject({ code: 400, error: 'folder not trusted by Claude Code' });
    expect((await bgRemote({ sessionId: '../x', cwd: proj }, { claudeDir: cd, home, run: f.run })).code).toBe(400);
    expect(f.calls).toEqual([]);
  });
  it('Remote Control with takeOver: the idle terminal is closed, then the session continues connected', async () => {
    transcript(FULL);
    reg(process.pid, { sessionId: FULL, cwd: proj, kind: 'interactive' });
    const stop = () => { for (const n of fs.readdirSync(path.join(cd, 'sessions'))) fs.rmSync(path.join(cd, 'sessions', n)); return { code: 200 }; };
    const f = fake();
    expect(await bgRemote({ sessionId: FULL, cwd: proj, takeOver: true }, { claudeDir: cd, home, run: f.run, stop, waitMs: 2000 })).toEqual({ code: 200, sessionId: FULL, copy: false });
    expect(f.calls[0].args).toEqual(['--resume', FULL, '--bg', '--remote-control']);
  });
  it('fork: a new background session from the conversation so far (claude --resume <id> --fork-session --bg); the original is never stopped or taken off the list', async () => {
    transcript(FULL); job('abcdef12', {}); reg(process.pid + 1, { sessionId: FULL, cwd: proj, kind: 'bg' });
    const FORK = '77777777-1111-4222-8333-444444444444';
    const f = fake({ id: FORK });
    const r = await bgFork({ sessionId: FULL, cwd: proj, message: '--try another way', mode: 'edits', model: 'claude-haiku-5-5', name: 'Fix login (fork)' }, { claudeDir: cd, home, run: f.run });
    expect(r).toEqual({ code: 200, sessionId: FORK });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].cwd).toBe(fs.realpathSync(proj));
    expect(f.calls[0].args).toEqual(['--resume', FULL, '--fork-session', '--bg', '--name', 'Fix login (fork)', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--', '--try another way']);
    expect(fs.existsSync(path.join(cd, 'jobs', 'abcdef12'))).toBe(true);
  });
  it('fork: Claude Code continuing the original instead of forking is an error, not a fork; bad input, an unknown session and an untrusted folder are refused', async () => {
    transcript(FULL);
    expect(await bgFork({ sessionId: FULL, cwd: proj, message: 'x', mode: 'ask' }, { claudeDir: cd, home, run: fake().run })).toMatchObject({ code: 502, error: expect.stringMatching(/did not fork/) });
    const f = fake({ id: '77777777-1111-4222-8333-444444444444' });
    for (const bad of [{ sessionId: '../x' }, { mode: 'bypassPermissions' }, { mode: undefined }, { message: ' ' }, { name: 'a\nb' }, { effort: 'huge' }, { cwd: 'rel' }])
      expect((await bgFork({ sessionId: FULL, cwd: proj, message: 'x', mode: 'ask', ...bad }, { claudeDir: cd, home, run: f.run })).code).toBe(400);
    expect((await bgFork({ sessionId: '12345678-1234-4234-8234-123456789012', cwd: proj, message: 'x', mode: 'ask' }, { claudeDir: cd, home, run: f.run })).code).toBe(404);
    fs.writeFileSync(path.join(home, '.claude.json'), '{}');
    expect(await bgFork({ sessionId: FULL, cwd: proj, message: 'x', mode: 'ask' }, { claudeDir: cd, home, run: f.run })).toMatchObject({ code: 400, error: 'folder not trusted by Claude Code' });
    expect(f.calls).toEqual([]);
  });
});

describe('Claude Code settings through the bridge (/config/settings/*)', () => {
  it('reads and writes the user settings; a folder outside home is refused; needs the token', async () => {
    const r1 = await (await post('/config/settings/read', { scope: 'user' })).json();
    expect(r1).toMatchObject({ exists: false, hash: 'none', values: {} });
    const w = await post('/config/settings/write', { scope: 'user', hash: 'none', set: { model: 'opus' } });
    expect(w.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'))).toEqual({ model: 'opus' });
    expect((await post('/config/settings/write', { scope: 'user', hash: 'none', set: { model: 'x' } })).status).toBe(409);
    expect((await post('/config/settings/read', { scope: 'project', cwd })).status).toBe(400); // a temp folder, not inside home
    expect((await post('/config/settings/read', { scope: 'user' }, {})).status).toBe(401);
  });
});

describe('bridge routes for background sessions', () => {
  it('/bg/start and /bg/message validate through HTTP and need the token', async () => {
    const s1 = await post('/bg/start', { cwd: '/etc', message: 'x', mode: 'ask' });
    expect(s1.status).toBe(400);
    const s2 = await post('/bg/message', { sessionId: 'nope', cwd, message: 'x' });
    expect(s2.status).toBe(400);
    expect((await post('/bg/start', {}, {})).status).toBe(401);
    expect((await post('/bg/fork', { sessionId: 'nope', cwd, message: 'x', mode: 'ask' })).status).toBe(400);
    expect((await post('/bg/fork', {}, {})).status).toBe(401);
    expect((await post('/bg/remote', { sessionId: 'nope', cwd })).status).toBe(400);
    expect((await post('/bg/remote', {}, {})).status).toBe(401);
    expect((await post('/cloud/start', { cwd: '/etc', task: 'x' })).status).toBe(400);
    expect((await post('/cloud/message', { id: 'nope', message: 'x' })).status).toBe(400);
    expect((await post('/cloud/start', {}, {})).status).toBe(401);
  });
});

describe('stopSchedule: a scheduled task to stop at its next run (the hook reads it)', () => {
  const SIDX = '4b75757d-9d2d-4f08-9efe-a82654e8b9a7';
  it('writes the task privately for that session, replaces an earlier stop of the same task, and keeps others', () => {
    const st = fs.mkdtempSync(path.join(os.tmpdir(), 'av-stop-'));
    expect(stopSchedule({ sessionId: SIDX, id: 'ffbf9ede', via: 'cron', prompt: 'check it' }, st, 1000).code).toBe(200);
    expect(stopSchedule({ sessionId: SIDX, id: 'loop', via: 'loop', prompt: '/loop x' }, st, 2000).code).toBe(200);
    expect(stopSchedule({ sessionId: SIDX, id: 'ffbf9ede', via: 'cron', prompt: 'check it' }, st, 3000).code).toBe(200);
    const f = path.join(st, 'stops', `${SIDX}.json`);
    expect(fs.statSync(f).mode & 0o777).toBe(0o600);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    expect(j.tasks).toEqual([
      { id: 'loop', via: 'loop', prompt: '/loop x', at: 2000, until: 2000 + 8 * 86400000 },
      { id: 'ffbf9ede', via: 'cron', prompt: 'check it', at: 3000, until: 3000 + 8 * 86400000 }]);
  });
  it('refuses what it cannot use', () => {
    const st = fs.mkdtempSync(path.join(os.tmpdir(), 'av-stop-'));
    expect(stopSchedule({ sessionId: '../x', id: 'a', via: 'cron', prompt: 'p' }, st).code).toBe(400);
    expect(stopSchedule({ sessionId: SIDX, id: 'a b', via: 'cron', prompt: 'p' }, st).code).toBe(400);
    expect(stopSchedule({ sessionId: SIDX, id: 'a', via: 'other', prompt: 'p' }, st).code).toBe(400);
    expect(stopSchedule({ sessionId: SIDX, id: 'a', via: 'cron', prompt: '  ' }, st).code).toBe(400);
    expect(fs.existsSync(path.join(st, 'stops'))).toBe(false);
  });
});

describe('cloud sessions (claude --cloud): started under a pseudo-terminal, followed up with -p --cloud <id>', () => {
  let home: string, cd: string, proj: string;
  const ID = 'session_01TestCloudSession000';
  const OUT = `\x1b[2J\x1b[HCreated cloud session: Fix the \x1b[1mlogin\x1b[22m test\r\nView: https://claude.ai/code/${ID}?from=cli&m=0\r\nResume with: claude --teleport ${ID}\r\n`;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-cloud-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj');
    fs.mkdirSync(proj); fs.mkdirSync(cd, { recursive: true });
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ projects: { [fs.realpathSync(proj)]: { hasTrustDialogAccepted: true } } }));
  });
  const fake = (out = OUT, code = 0) => { const calls: { args: string[]; cwd: string }[] = []; return { calls, run: async (args: string[], cwd: string) => { calls.push({ args, cwd }); return { code, out, err: '' }; } }; };
  it('reads the title and the link Claude Code prints; only its own link form', () => {
    expect(parseCloudStart(OUT)).toEqual({ id: ID, url: `https://claude.ai/code/${ID}`, title: 'Fix the login test' });
    expect(parseCloudStart('View: https://evil.example/code/session_01TestCloudSession000')).toBeNull();
    expect(parseCloudStart('Created cloud session: x')).toBeNull();
  });
  it('start: claude --cloud <task> [--model] in the folder; answers id, link and title', async () => {
    const f = fake();
    expect(await cloudStart({ cwd: proj, task: 'Fix the login test', model: 'claude-haiku-5-5' }, { claudeDir: cd, home, pty: f.run })).toEqual({ code: 200, id: ID, url: `https://claude.ai/code/${ID}`, title: 'Fix the login test' });
    expect(f.calls[0]).toEqual({ args: ['--cloud', 'Fix the login test', '--model', 'claude-haiku-5-5'], cwd: fs.realpathSync(proj) });
  });
  it('start refused: a task that reads as a flag, bad input, a folder Claude Code never trusted; nothing runs', async () => {
    const f = fake();
    for (const bad of [{ task: '--dangerously-skip-permissions' }, { task: ' ' }, { task: 'x'.repeat(20001) }, { model: 'a b' }, { cwd: '/etc' }, { cwd: 'rel' }])
      expect((await cloudStart({ cwd: proj, task: 'x', ...bad }, { claudeDir: cd, home, pty: f.run })).code).toBe(400);
    fs.writeFileSync(path.join(home, '.claude.json'), '{}');
    expect(await cloudStart({ cwd: proj, task: 'x' }, { claudeDir: cd, home, pty: f.run })).toMatchObject({ code: 400, error: 'folder not trusted by Claude Code' });
    expect(f.calls).toEqual([]);
  });
  it('start: no link in what Claude printed → its last words as the error', async () => {
    const r = await cloudStart({ cwd: proj, task: 'x' }, { claudeDir: cd, home, pty: fake('\x1b[31mError: Branch is not on GitHub\x1b[0m\r\n', 1).run });
    expect(r).toMatchObject({ code: 502, error: 'Error: Branch is not on GitHub' });
  });
  it('a follow-up: claude -p --cloud <id> --output-format json -- <message>', async () => {
    const f = fake(JSON.stringify({ ok: true, session_id: ID, url: `https://claude.ai/code/${ID}?from=cli&m=0` }));
    expect(await cloudMessage({ id: ID, message: '--also update the docs', cwd: proj }, { home, run: f.run })).toEqual({ code: 200 });
    expect(f.calls[0]).toEqual({ args: ['-p', '--cloud', ID, '--output-format', 'json', '--', '--also update the docs'], cwd: proj });
    const g = fake(JSON.stringify({ ok: false, session_id: ID, error: 'session archived' }), 1);
    expect(await cloudMessage({ id: ID, message: 'x' }, { home, run: g.run })).toMatchObject({ code: 502, error: 'session archived' });
    expect(g.calls[0].cwd).toBe(home); // no folder: from home
    for (const bad of [{ id: 'cse_x' }, { id: '../x' }, { message: '' }])
      expect((await cloudMessage({ id: ID, message: 'x', ...bad }, { home, run: f.run })).code).toBe(400);
  });
  it('the pseudo-terminal: script with the arguments as they are on macOS; each one single-quoted for script -c on Linux', () => {
    expect(ptyArgv('/bin/claude', ['--cloud', "it's $(rm -rf ~)"], 'darwin')).toEqual(['script', ['-q', '/dev/null', '/bin/claude', '--cloud', "it's $(rm -rf ~)"]]);
    expect(ptyArgv('/bin/claude', ['--cloud', "it's $(rm -rf ~)"], 'linux')).toEqual(['script', ['-q', '-e', '-c', "'/bin/claude' '--cloud' 'it'\\''s $(rm -rf ~)'", '/dev/null']]);
  });
});

describe('updating Claude Code, and restarting a background session on the new version', () => {
  const fake = (answers: Record<string, { code: number; out: string; err?: string }>) => {
    const calls: string[][] = [];
    return { calls, run: async (args: string[]) => { calls.push(args); return { err: '', ...(answers[args[0]!] ?? { code: 0, out: '' }) }; } };
  };
  it('version: what claude --version prints, only its N.N.N', async () => {
    expect(await claudeVersion({ run: fake({ '--version': { code: 0, out: '2.1.341 (Claude Code)\n' } }).run })).toEqual({ code: 200, version: '2.1.341' });
    expect((await claudeVersion({ run: fake({ '--version': { code: 1, out: '', err: 'not found' } }).run })).code).toBe(502);
  });
  it('update: claude update, then its version; the output without escapes, the last lines only', async () => {
    const out = '\x1b[32mCurrent version: 2.1.340\x1b[0m\r\n' + Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n') + '\nSuccessfully updated from 2.1.340 to version 2.1.341\n';
    const f = fake({ update: { code: 0, out }, '--version': { code: 0, out: '2.1.341 (Claude Code)' } });
    const r = await claudeUpdate({ run: f.run });
    expect(f.calls).toEqual([['update'], ['--version']]);
    expect(r).toMatchObject({ code: 200, ok: true, version: '2.1.341' });
    expect(r.output).toMatch(/Successfully updated from 2\.1\.340 to version 2\.1\.341$/);
    expect(r.output).not.toMatch(/\x1b|line 0\n/);
    expect(r.output.split('\n').length).toBeLessThanOrEqual(30);
  });
  it('update that fails: ok false with what it said; one at a time', async () => {
    const f = fake({ update: { code: 1, out: '', err: 'Error: permission denied, /usr/local/lib' } });
    expect(await claudeUpdate({ run: f.run })).toMatchObject({ code: 200, ok: false, output: 'Error: permission denied, /usr/local/lib' });
    let release!: () => void;
    const slow = { run: (args: string[]) => new Promise<any>(r => { release = () => r({ code: 0, out: args[0] === 'update' ? 'ok' : '2.1.341', err: '' }); }) };
    const first = claudeUpdate(slow);
    expect(await claudeUpdate(slow)).toMatchObject({ code: 409 });
    release(); await new Promise(r => setTimeout(r, 0)); release(); await first;
  });
  describe('respawn', () => {
    let cd: string;
    const SID = 'abcdef12-2222-3333-4444-555555555555';
    const reg = (o: object) => fs.writeFileSync(path.join(cd, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: SID, cwd: '/p', ...o }));
    beforeEach(() => { cd = fs.mkdtempSync(path.join(os.tmpdir(), 'av-resp-')); fs.mkdirSync(path.join(cd, 'sessions')); });
    it('an idle background session: claude respawn <its short id>', async () => {
      reg({ kind: 'bg', status: 'idle' });
      const f = fake({ respawn: { code: 0, out: 'restarted abcdef12' } });
      expect(await respawnSession({ sessionId: SID }, { claudeDir: cd, run: f.run })).toEqual({ code: 200 });
      expect(f.calls).toEqual([['respawn', 'abcdef12']]);
    });
    it('refused: busy (it would cut the running step), a terminal session, not running, a bad id; nothing runs', async () => {
      const f = fake({});
      reg({ kind: 'bg', status: 'busy' });
      expect(await respawnSession({ sessionId: SID }, { claudeDir: cd, run: f.run })).toMatchObject({ code: 409 });
      reg({ kind: 'interactive', status: 'idle' });
      expect(await respawnSession({ sessionId: SID }, { claudeDir: cd, run: f.run })).toMatchObject({ code: 409, terminal: true });
      fs.rmSync(path.join(cd, 'sessions', `${process.pid}.json`));
      expect((await respawnSession({ sessionId: SID }, { claudeDir: cd, run: f.run })).code).toBe(404);
      expect((await respawnSession({ sessionId: '../x' }, { claudeDir: cd, run: f.run })).code).toBe(400);
      expect(f.calls).toEqual([]);
    });
  });
});

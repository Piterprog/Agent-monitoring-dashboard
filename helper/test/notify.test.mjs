// Tests for helper/notify.mjs and helper/notify.sh, each in a throw-away HOME against a fake dashboard. No dependencies:
//   node --test helper/test/*.test.mjs
// Never shows a real notification: osascript / notify-send are fakes on PATH that only record their argv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pickAlerts, notifyCommand, clean, titleFor, daySummaryDue } from '../notify.mjs';

const HELPER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const NOW = Date.parse('2026-11-30T12:00:00Z');
const al = (key, kind = 'stuck', text = 'Fix login — no response for 12 min while working') => ({ key, kind, sessionId: 'S', since: NOW - 720_000, text });
const ON = { alertStuckMin: 10, alertWaitMin: 5 };
const live = (alerts, presence = {}) => ({ sessions: [], serverTime: NOW, alerts, presence });

test('pickAlerts: each key once; only enabled kinds', () => {
  const st = { seen: {} };
  assert.deepEqual(pickAlerts(st, live([al('a'), al('b', 'waiting')]), ON).map(a => a.key), ['a', 'b']);
  assert.deepEqual(pickAlerts(st, live([al('a'), al('b', 'waiting')]), ON), []);
  assert.deepEqual(pickAlerts(st, live([al('c'), al('d', 'waiting')]), { alertStuckMin: 10, alertWaitMin: 0 }).map(a => a.key), ['c']);
  // a key skipped while its kind was off does not fire later (it was not news then either)
  assert.deepEqual(pickAlerts(st, live([al('d', 'waiting')]), ON), []);
});

test('pickAlerts: quiet while a dashboard tab was in view or notifying in the last 30 s — and those alerts stay shown', () => {
  const st = { seen: {} };
  assert.deepEqual(pickAlerts(st, live([al('a')], { visibleAt: NOW - 5_000 }), ON), []);
  assert.deepEqual(pickAlerts(st, live([al('b')], { notifyAt: NOW - 29_000 }), ON), []);
  // the tab is gone: old alerts were already covered by it, a new one shows
  assert.deepEqual(pickAlerts(st, live([al('a'), al('b'), al('c')], { visibleAt: NOW - 31_000, notifyAt: NOW - 40_000 }), ON).map(a => a.key), ['c']);
});

test('pickAlerts: garbage from the API is ignored; old keys are forgotten after 6 h', () => {
  const st = { seen: { old: NOW - 7 * 3_600_000, recent: NOW - 60_000 } };
  assert.deepEqual(pickAlerts(st, { serverTime: NOW, alerts: [null, { key: 5 }, { key: 'x', kind: 'evil', text: 't' }] }, ON), []);
  assert.deepEqual(Object.keys(st.seen).sort(), ['recent']);
  assert.deepEqual(pickAlerts(st, {}, ON), []);
});

test('daySummaryDue: from the chosen local time, once per local day, off by default; a notifying dashboard tab covers it', () => {
  const at = (hm, d = '2026-11-30') => new Date(`${d}T${hm}:00`); // the helper's local clock
  const on = { notifyDaySummary: true, daySummaryAt: '18:00' };
  const quiet = live([]);
  const st = { seen: {} };
  assert.equal(daySummaryDue(st, {}, quiet, at('20:00')), null, 'off by default');
  assert.equal(daySummaryDue(st, { ...on, notifyDaySummary: false }, quiet, at('20:00')), null);
  assert.equal(daySummaryDue(st, on, quiet, at('17:59')), null);
  assert.deepEqual(daySummaryDue(st, on, quiet, at('18:00')), { date: '2026-11-30', show: true });
  // shown (the caller records it): not again that day, again the next evening only
  st.day = '2026-11-30';
  assert.equal(daySummaryDue(st, on, quiet, at('23:00')), null);
  assert.equal(daySummaryDue(st, on, quiet, at('09:00', '2026-12-01')), null);
  assert.deepEqual(daySummaryDue(st, on, quiet, at('18:30', '2026-12-01')), { date: '2026-12-01', show: true });
  // a dashboard tab that shows notifications itself has it: the day is taken, nothing shown here
  assert.deepEqual(daySummaryDue({ seen: {} }, on, live([], { notifyAt: NOW - 5_000 }), at('18:30')), { date: '2026-11-30', show: false });
  // a tab merely in view does not show a notification: the helper still does
  assert.deepEqual(daySummaryDue({ seen: {} }, on, live([], { visibleAt: NOW - 5_000 }), at('18:30')), { date: '2026-11-30', show: true });
  assert.equal(daySummaryDue({ seen: {} }, { notifyDaySummary: true, daySummaryAt: '6pm' }, quiet, at('20:00')), null);
});

test('clean: one line, no control characters, bounded length', () => {
  assert.equal(clean('a\nb\u0007\tc  d'), 'a b c d');
  assert.equal(clean('x'.repeat(500), 20).length, 20);
  assert.equal(clean(undefined), '');
});

test('notifyCommand: the text is an argument, never part of a script or a shell line', () => {
  const evil = '"; do shell script "touch /tmp/pwned" --"\' $(touch /tmp/pwned) `x`';
  const [cmd, args] = notifyCommand('darwin', 'Agent Monitor', evil);
  assert.equal(cmd, 'osascript');
  assert.equal(args.at(-1), evil);
  assert.equal(args.at(-2), 'Agent Monitor');
  assert.ok(args.slice(0, -2).every(a => !a.includes('pwned')), 'the AppleScript itself never contains the text');
  const [lc, la] = notifyCommand('linux', 'Agent Monitor', '-x ' + evil);
  assert.equal(lc, 'notify-send');
  assert.deepEqual(la.slice(-3), ['--', 'Agent Monitor', '-x ' + evil]);
  assert.equal(notifyCommand('win32', 't', 'b'), null);
  assert.match(titleFor({ kind: 'stuck' }), /stuck/i);
  assert.match(titleFor({ kind: 'waiting' }), /waiting/i);
});

/** a fake dashboard on 127.0.0.1 that records what it was asked */
async function fakeDashboard(state) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers, method: req.method });
    const body = req.url === '/api/live' ? state.live : req.url === '/api/settings' ? state.settings : req.url.startsWith('/api/day?') ? state.day : null;
    if (!body) { res.writeHead(404).end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise(r => srv.close(r)) };
}

/** PATH dir with a fake osascript / notify-send that append their argv (one per line, then ---) to $AV_TEST_OUT */
function fakeNotifiers() {
  const bin = tmp('av-nbin-');
  for (const n of ['osascript', 'notify-send']) {
    fs.writeFileSync(path.join(bin, n), '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done >> "$AV_TEST_OUT"\necho --- >> "$AV_TEST_OUT"\n', { mode: 0o755 });
  }
  return bin;
}

test('notify.mjs --once: native notification via argv, deduped across runs, no Origin header, nothing executed from the text', async () => {
  const home = tmp('av-nhome-'), out = path.join(home, 'calls.txt'), marker = path.join(home, 'pwned');
  const evil = `Fix "login" — no response for 12 min'; do shell script "touch ${marker}" $(touch ${marker})`;
  const state = { live: { ...live([al('k1', 'stuck', evil)]), serverTime: Date.now() }, settings: ON };
  const d = await fakeDashboard(state);
  const env = { PATH: `${fakeNotifiers()}:${process.env.PATH}`, HOME: home, AV_URL: d.url, AV_NOTIFY_PLATFORM: 'darwin', AV_TEST_OUT: out };
  const run = () => new Promise(res => { const p = spawn(process.execPath, [path.join(HELPER, 'notify.mjs'), '--once'], { env }); let o = ''; p.stdout.on('data', x => (o += x)); p.stderr.on('data', x => (o += x)); p.on('close', code => res({ code, o })); });
  try {
    let r = await run();
    assert.equal(r.code, 0, r.o);
    const calls = fs.readFileSync(out, 'utf8');
    assert.ok(calls.includes(evil + '\n---'), calls);
    assert.match(calls, /Agent Monitor/);
    assert.equal(fs.existsSync(marker), false, 'the text never reaches a shell');
    assert.ok(d.seen.every(s => s.method === 'GET' && !('origin' in s.headers)), 'read-only GETs without an Origin header');
    assert.deepEqual([...new Set(d.seen.map(s => s.url))].sort(), ['/api/live', '/api/settings']);
    // the state file lives in ~/.agents-view and holds keys only
    const st = JSON.parse(fs.readFileSync(path.join(home, '.agents-view', 'notify-state.json'), 'utf8'));
    assert.deepEqual(Object.keys(st.seen), ['k1']);
    // a second run (or a restart) does not repeat it
    r = await run();
    assert.equal(r.code, 0, r.o);
    assert.equal(fs.readFileSync(out, 'utf8'), calls);
    // a dashboard tab in view: quiet
    state.live = { ...live([al('k1'), al('k2', 'waiting')], { visibleAt: Date.now() }), serverTime: Date.now() };
    await run();
    assert.equal(fs.readFileSync(out, 'utf8'), calls);
    // Linux: notify-send
    state.live = { ...live([al('k3', 'waiting', 'Deploy — waiting for your approval for 6 min')]), serverTime: Date.now() };
    r = await new Promise(res => { const p = spawn(process.execPath, [path.join(HELPER, 'notify.mjs'), '--once'], { env: { ...env, AV_NOTIFY_PLATFORM: 'linux' } }); p.on('close', code => res({ code })); });
    assert.equal(r.code, 0);
    assert.match(fs.readFileSync(out, 'utf8'), /--app-name=Agent Monitor\n--\n.*waiting.*\nDeploy — waiting for your approval for 6 min\n---/);
  } finally { await d.close(); }
});

test('notify.mjs --once: the evening day summary once per day, with the dashboard\'s headline', async () => {
  const home = tmp('av-nhome-'), out = path.join(home, 'calls.txt');
  const state = { live: { ...live([]), serverTime: Date.now() }, settings: { ...ON, notifyDaySummary: true, daySummaryAt: '00:00' }, day: { headline: 'Today: 3 sessions · $4.20 · 1 unfinished' } };
  const d = await fakeDashboard(state);
  const env = { PATH: `${fakeNotifiers()}:${process.env.PATH}`, HOME: home, AV_URL: d.url, AV_NOTIFY_PLATFORM: 'darwin', AV_TEST_OUT: out };
  const run = () => new Promise(res => { const p = spawn(process.execPath, [path.join(HELPER, 'notify.mjs'), '--once'], { env }); let o = ''; p.stdout.on('data', x => (o += x)); p.on('close', code => res({ code, o })); });
  try {
    let r = await run();
    assert.equal(r.code, 0, r.o);
    const calls = fs.readFileSync(out, 'utf8');
    assert.match(calls, /day summary\nToday: 3 sessions · \$4\.20 · 1 unfinished\n---/);
    const dayReq = d.seen.find(s => s.url.startsWith('/api/day?'));
    assert.ok(dayReq && dayReq.method === 'GET' && !('origin' in dayReq.headers));
    assert.match(dayReq.url, /[?&]date=\d{4}-\d{2}-\d{2}/);
    assert.match(dayReq.url, /[?&]tz=-?\d+/);
    const st = JSON.parse(fs.readFileSync(path.join(home, '.agents-view', 'notify-state.json'), 'utf8'));
    assert.match(st.day, /^\d{4}-\d{2}-\d{2}$/);
    // a second run (or a restart) the same day: nothing new
    r = await run();
    assert.equal(fs.readFileSync(out, 'utf8'), calls);
    assert.equal(d.seen.filter(s => s.url.startsWith('/api/day?')).length, 1);
  } finally { await d.close(); }
});

test('notify.mjs only talks to this computer', () => {
  const r = spawnSync(process.execPath, [path.join(HELPER, 'notify.mjs'), '--once'], { env: { PATH: process.env.PATH, HOME: tmp('av-nhome-'), AV_URL: 'http://example.com:7420' }, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /127\.0\.0\.1/);
});

test('notify.sh start | status | stop', async () => {
  const home = tmp('av-nsh-');
  const d = await fakeDashboard({ live: live([]), settings: ON });
  const sh = (...a) => spawnSync('sh', [path.join(HELPER, 'notify.sh'), ...a], { env: { PATH: process.env.PATH, HOME: home, AV_URL: d.url }, encoding: 'utf8' });
  try {
    let r = sh('status');
    assert.equal(r.status, 1); assert.match(r.stdout, /not running/);
    r = sh('start');
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /running/);
    const pid = Number(fs.readFileSync(path.join(home, '.agents-view', 'notify.pid'), 'utf8'));
    assert.ok(pid > 0);
    r = sh('status');
    assert.equal(r.status, 0); assert.match(r.stdout, new RegExp(`running \\(pid ${pid}`));
    r = sh('stop');
    assert.equal(r.status, 0); assert.match(r.stdout, /stopped/);
    assert.throws(() => process.kill(pid, 0));
    assert.equal(sh('status').status, 1);
    assert.equal(sh('bogus').status, 2);
  } finally { await d.close(); spawnSync('sh', [path.join(HELPER, 'notify.sh'), 'stop'], { env: { PATH: process.env.PATH, HOME: home } }); }
});

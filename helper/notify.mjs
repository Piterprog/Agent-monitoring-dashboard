#!/usr/bin/env node
// Agent Monitor host notifier (optional). Runs on your computer, outside Docker: every 10 s it reads the dashboard's
// stuck / waiting-too-long alerts from http://127.0.0.1:7420 (read-only GETs, no token, no Origin header) and shows each
// new one once as a native notification — macOS: osascript, Linux: notify-send. With Settings → Notifications → "Day summary at
// 18:00" on, it also shows one evening summary per local day ("Today: 3 sessions · $4.20 · 1 unfinished", from GET /api/day). It stays quiet while a dashboard tab is in
// view or shows notifications itself (POST /api/presence, last 30 s), so you never get the same alert twice.
// Nothing leaves the computer: it only talks to 127.0.0.1 / localhost. Start / stop with `sh helper/notify.sh`.
//   node helper/notify.mjs          poll until stopped
//   node helper/notify.mjs --once   one poll (tests)
// Env: AV_URL (http://127.0.0.1:7420), AV_NOTIFY_INTERVAL_MS (10000)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const QUIET_MS = 30_000;
const FORGET_MS = 6 * 3_600_000;
const KINDS = new Set(['stuck', 'waiting']);

/** One line of plain text: no control characters (newlines included), at most `max` characters. */
export function clean(t, max = 240) {
  return String(t ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export const titleFor = a => (a.kind === 'stuck' ? 'Agent Monitor — an agent seems stuck' : 'Agent Monitor — still waiting for you');

/**
 * The alerts to show now. `state.seen` maps key → last time it was listed (persisted, so a restart does not repeat).
 * Every listed alert is remembered, also the ones not shown: a kind that is off, or a dashboard tab covering it.
 */
export function pickAlerts(state, live, settings) {
  const now = Number.isFinite(live?.serverTime) ? live.serverTime : Date.now();
  const p = live?.presence ?? {};
  const covered = Math.max(Number(p.visibleAt) || 0, Number(p.notifyAt) || 0) > now - QUIET_MS;
  const on = { stuck: Number(settings?.alertStuckMin) > 0, waiting: Number(settings?.alertWaitMin) > 0 };
  const out = [];
  for (const a of Array.isArray(live?.alerts) ? live.alerts : []) {
    if (!a || typeof a.key !== 'string' || !KINDS.has(a.kind) || typeof a.text !== 'string') continue;
    const fresh = !Object.hasOwn(state.seen, a.key);
    state.seen[a.key] = now;
    if (fresh && !covered && on[a.kind]) out.push(a);
  }
  for (const k of Object.keys(state.seen)) if (now - state.seen[k] > FORGET_MS) delete state.seen[k];
  return out;
}

const p2 = n => String(n).padStart(2, '0');
const localDate = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/**
 * The evening day summary: due from the chosen local time (`now` = this computer's clock), once per local day (`state.day`).
 * { date, show } when due — show: false when a dashboard tab shows notifications itself (it shows this one; the day is taken
 * either way). A tab merely in view does not count: it would not show a notification.
 */
export function daySummaryDue(state, settings, live, now = new Date()) {
  if (settings?.notifyDaySummary !== true || typeof settings.daySummaryAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.daySummaryAt)) return null;
  const date = localDate(now);
  if (state.day === date || `${p2(now.getHours())}:${p2(now.getMinutes())}` < settings.daySummaryAt) return null;
  const serverNow = Number.isFinite(live?.serverTime) ? live.serverTime : Date.now();
  const tabNotifies = (Number(live?.presence?.notifyAt) || 0) > serverNow - QUIET_MS;
  return { date, show: !tabNotifies };
}

/**
 * The native notification command: the text goes in as arguments, never into a shell line or the AppleScript source.
 * macOS: osascript passes the words after the script to `on run argv`. Linux: `--` ends notify-send's options.
 */
export function notifyCommand(platform, title, body) {
  if (platform === 'darwin') return ['osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, body]];
  if (platform === 'linux' || platform === 'freebsd' || platform === 'openbsd') return ['notify-send', ['--app-name=Agent Monitor', '--', title, body]];
  return null;
}

/** Only this computer: the dashboard is published on 127.0.0.1. */
export function localUrl(u) {
  try { const x = new URL(u); return x.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(x.hostname) ? x.origin : null; } catch { return null; }
}

const stateFile = () => path.join(os.homedir(), '.agents-view', 'notify-state.json');
function loadState() {
  try { const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); if (s && typeof s.seen === 'object' && s.seen) return { seen: s.seen, ...(typeof s.day === 'string' ? { day: s.day } : {}) }; } catch { /* first run */ }
  return { seen: {} };
}
function saveState(s) {
  const f = stateFile();
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', JSON.stringify({ seen: s.seen, ...(s.day ? { day: s.day } : {}) }), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  } catch (e) { log(`cannot save ${f}: ${e.message}`); }
}

const log = m => console.log(`${new Date().toISOString()} ${m}`);

async function getJson(base, p) {
  // a plain GET: Node's fetch sends no Origin header; never follow a redirect away from this computer
  const r = await fetch(base + p, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return r.json();
}

function show(platform, title, body) {
  const c = notifyCommand(platform, title, body);
  if (!c) { log(`(no native notifications on ${platform}) ${title}: ${body}`); return Promise.resolve(); }
  return new Promise(res => execFile(c[0], c[1], { timeout: 10_000 }, err => {
    if (err) log(err.code === 'ENOENT' ? `${c[0]} not found — ${title}: ${body}` : `${c[0]} failed: ${err.message}`);
    res();
  }));
}

/** One poll: read alerts + settings, show what is new, remember it. A dashboard that does not answer is skipped quietly. */
export async function pollOnce(base, platform, state) {
  let live, settings;
  try { [live, settings] = await Promise.all([getJson(base, '/api/live'), getJson(base, '/api/settings')]); }
  catch (e) { return { error: e.message }; }
  const list = pickAlerts(state, live, settings);
  for (const a of list) { await show(platform, titleFor(a), clean(a.text)); log(`notified ${a.kind} ${clean(a.key, 120)}`); }
  let shown = list.length;
  const due = daySummaryDue(state, settings, live);
  if (due && !due.show) state.day = due.date;
  else if (due) {
    // the day in this computer's zone; a dashboard that does not answer is asked again on the next poll
    const now = new Date();
    let tzName = '';
    try { tzName = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* the offset is enough */ }
    try {
      const d = await getJson(base, `/api/day?tz=${now.getTimezoneOffset()}&tzName=${encodeURIComponent(tzName)}&date=${due.date}`);
      if (typeof d?.headline === 'string' && d.headline) { await show(platform, 'Agent Monitor — day summary', clean(d.headline)); log(`notified day summary ${due.date}`); shown++; }
      state.day = due.date;
    } catch (e) { log(`day summary not loaded: ${e.message}`); }
  }
  saveState(state);
  return { shown };
}

async function main() {
  const base = localUrl(process.env.AV_URL || 'http://127.0.0.1:7420');
  if (!base) { console.error('Agent Monitor notifier: AV_URL must be http://127.0.0.1, localhost or [::1] — it never talks to another computer'); process.exit(2); }
  const platform = process.env.AV_NOTIFY_PLATFORM || process.platform;
  const state = loadState();
  if (process.argv.includes('--once')) { const r = await pollOnce(base, platform, state); if (r.error) log(`dashboard not reachable: ${r.error}`); return; }
  const every = Math.max(2000, Number(process.env.AV_NOTIFY_INTERVAL_MS) || 10_000);
  log(`Agent Monitor notifier watching ${base} every ${every / 1000}s (${platform})`);
  let down = false;
  for (;;) {
    const r = await pollOnce(base, platform, state);
    if (r.error && !down) log(`dashboard not reachable (${r.error}) — will keep trying`);
    if (!r.error && down) log('dashboard reachable again');
    down = !!r.error;
    await new Promise(res => setTimeout(res, every));
  }
}

const entry = (() => { try { return fs.realpathSync(process.argv[1] ?? ''); } catch { return ''; } })();
if (entry && entry === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
  main().catch(e => { console.error(e); process.exit(1); });
}

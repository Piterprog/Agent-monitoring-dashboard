import fs from 'node:fs';
import path from 'node:path';
import type { ClaudeCodeNews } from '@av/shared';
import { CHECK_EVERY_MS, newerThan } from './updateCheck.js';

/**
 * What is new in Claude Code: the installed version (from the newest transcript, read-only) against Anthropic's
 * official changelog. Only while the user has the update check on; one GET of the top 256 KB of the file (a Range), a
 * generic User-Agent, nothing about the user.
 */
export const CHANGELOG_URL = 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md';
const HEADERS = { 'User-Agent': 'agent-monitor', Range: 'bytes=0-262143' };
const SEMVER = /^\d+\.\d+\.\d+$/;
const KEEP = 5;
const NOTE_MAX = 400;

/** `## x.y.z` sections, newest first, each with its `- ` notes; a section cut off by the Range (no notes) is dropped */
export function parseChangelog(md: string, max: number): { version: string; notes: string[] }[] {
  const out: { version: string; notes: string[] }[] = [];
  let cur: { version: string; notes: string[] } | null = null;
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    const h = /^##\s+(\S+)\s*$/.exec(line);
    if (h) { cur = SEMVER.test(h[1]!) ? { version: h[1]!, notes: [] } : null; if (cur) out.push(cur); continue; }
    const n = /^\s*[-*]\s+(.+)$/.exec(line);
    if (n && cur) cur.notes.push(n[1]!.slice(0, NOTE_MAX));
  }
  return out.filter(r => r.notes.length).slice(0, max);
}

/** the version in the last line of the most recently written transcript (`projects/<dir>/<sid>.jsonl`) */
export function installedClaudeCode(claudeDir: string): string | null {
  const root = path.join(claudeDir, 'projects');
  let best: { f: string; m: number } | null = null;
  try {
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const dir = path.join(root, d.name);
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue;
        const m = fs.statSync(path.join(dir, f)).mtimeMs;
        if (!best || m > best.m) best = { f: path.join(dir, f), m };
      }
    }
  } catch { return null; }
  if (!best) return null;
  try {
    const fd = fs.openSync(best.f, 'r');
    try {
      const size = fs.fstatSync(fd).size, len = Math.min(size, 65_536), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const all = [...buf.toString('utf8').matchAll(/"version"\s*:\s*"(\d+\.\d+\.\d+)"/g)];
      return all.length ? all[all.length - 1]![1]! : null;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

export function createClaudeCodeChecker(o: { fetch: typeof fetch; now: () => number; enabled: () => boolean; installed: () => string | null }) {
  let all: { version: string; notes: string[] }[] = [];
  let checkedAt: number | null = null, error: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null, running: Promise<ClaudeCodeNews> | null = null;

  const status = (): ClaudeCodeNews => {
    const enabled = o.enabled(), installed = o.installed();
    if (!enabled) return { enabled, installed, latest: null, releases: [], behind: 0, more: false, checkedAt, error };
    const newer = installed ? all.filter(r => newerThan(r.version, installed)) : [];
    return { enabled, installed, latest: all[0]?.version ?? null, releases: newer.length ? newer.slice(0, KEEP) : all.slice(0, 1), behind: newer.length, more: !!newer.length && newer.length === all.length, checkedAt, error };
  };

  const run = async (): Promise<ClaudeCodeNews> => {
    try {
      const r = await o.fetch(CHANGELOG_URL, { method: 'GET', headers: HEADERS, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
      const parsed = parseChangelog(await r.text(), 30);
      if (!parsed.length) throw new Error('the changelog had no versions');
      all = parsed; error = null;
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    checkedAt = o.now();
    return status();
  };

  const check = (): Promise<ClaudeCodeNews> => {
    if (!o.enabled()) return Promise.resolve(status());
    running ??= run().finally(() => { running = null; });
    return running;
  };

  return {
    status,
    check,
    refreshIfStale(maxAgeMs: number): Promise<ClaudeCodeNews> {
      if (!o.enabled() || (checkedAt !== null && o.now() - checkedAt < maxAgeMs)) return Promise.resolve(status());
      return check();
    },
    start() { if (timer) return; void check(); timer = setInterval(() => { void check(); }, CHECK_EVERY_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}

export type ClaudeCodeChecker = ReturnType<typeof createClaudeCodeChecker>;

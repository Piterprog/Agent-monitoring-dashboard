import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readLimits } from '../src/ingest/limits.js';

const HELPER = path.resolve(__dirname, '../../helper/agents-view-statusline.sh');
const sample = JSON.stringify({ session_id: 'S1', cost: { total_cost_usd: 1.23 }, context_window: { used_percentage: 42 }, rate_limits: { five_hour: { used_percentage: 58.4, resets_at: 1800000000 }, seven_day: { used_percentage: 31, resets_at: 1800500000 } } });

function run(stdin: string, env: Record<string, string> = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-helper-'));
  const r = spawnSync('sh', [HELPER], { input: stdin, env: { PATH: process.env.PATH!, HOME: home, ...env }, encoding: 'utf8', timeout: 5000 });
  return { ...r, home };
}

describe('statusline helper', () => {
  it('writes limits.json and prints a short line', () => {
    const r = run(sample);
    expect(r.status).toBe(0);
    const j = JSON.parse(fs.readFileSync(path.join(r.home, '.agents-view', 'limits.json'), 'utf8'));
    expect(j).toMatchObject({ sessionId: 'S1', fiveHour: { usedPct: 58.4, resetsAt: 1800000000 }, sevenDay: { usedPct: 31 }, costUsd: 1.23, contextPct: 42 });
    expect(r.stdout).toContain('5h 58%');
  });
  it('forwards stdin to the wrapped statusline and prints its output', () => {
    const r = run(sample, { AV_WRAPPED_STATUSLINE: 'cat | wc -c' });
    expect(r.status).toBe(0);
    expect(Number(r.stdout.trim())).toBe(sample.length);
  });
  it('never fails on garbage', () => {
    const r = run('{not json');
    expect(r.status).toBe(0);
    expect(fs.existsSync(path.join(r.home, '.agents-view', 'limits.json'))).toBe(false);
  });
});

describe('readLimits', () => {
  it('parses, marks stale after 15 min, null when missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-lim-'));
    const f = path.join(dir, 'limits.json');
    expect(readLimits(f, Date.now())).toBeNull();
    fs.writeFileSync(f, JSON.stringify({ ts: 1000, fiveHour: { usedPct: 10, resetsAt: 5 } }));
    expect(readLimits(f, 1000 + 60_000)).toMatchObject({ ts: 1000, fiveHour: { usedPct: 10, resetsAt: 5000 }, stale: false }); // resets_at is seconds; the server works in ms
    expect(readLimits(f, 1000 + 16 * 60_000)!.stale).toBe(true);
  });
  it('carries the per-model weekly limits and skips broken entries', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-lim-'));
    const f = path.join(dir, 'limits.json');
    fs.writeFileSync(f, JSON.stringify({ ts: 1000, sevenDaySonnet: { usedPct: 12.5, resetsAt: 7 }, sevenDayOpus: { usedPct: 'x' },
      modelScoped: [{ name: 'Opus', usedPct: 44, resetsAt: 9 }, { name: 'NoPct' }, { usedPct: 3 }, 'junk'] }));
    const l = readLimits(f, 2000)!;
    expect(l.sevenDaySonnet).toEqual({ usedPct: 12.5, resetsAt: 7000 });
    expect(l.sevenDayOpus).toBeUndefined();
    expect(l.modelScoped).toEqual([{ name: 'Opus', usedPct: 44, resetsAt: 9000 }]);
    fs.writeFileSync(f, JSON.stringify({ ts: 1000, modelScoped: 'nope' }));
    expect(readLimits(f, 2000)!.modelScoped).toBeUndefined();
  });
});

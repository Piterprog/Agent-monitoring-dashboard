import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { UpdateStatus } from '@av/shared';
import { cleanNotes, showUpdateButton, skippedVersion, skipVersion, updateOutcome, useUpdateProgress, updateToAnnounce, markAnnounced } from './update';

const st = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({ installed: '0.1.2', enabled: true, checkedAt: 1, error: null, available: true, command: 'git pull && sh start.sh',
  latest: { version: '0.2.0', notes: '* x', url: 'https://github.com/x/releases/tag/v0.2.0', publishedAt: '2026-12-02T10:00:00Z' }, ...over });

describe('showUpdateButton', () => {
  it('shows for an enabled check that found a newer release', () => { expect(showUpdateButton(st(), null)).toBe(true); });
  it('never while the check is off', () => { expect(showUpdateButton(st({ enabled: false }), null)).toBe(false); });
  it('not for the version you put off with Later', () => { expect(showUpdateButton(st(), '0.2.0')).toBe(false); });
  it('comes back for the next version after Later', () => { expect(showUpdateButton(st({ latest: { ...st().latest!, version: '0.2.1' } }), '0.2.0')).toBe(true); });
  it('not before the first answer, nor when nothing is newer', () => {
    expect(showUpdateButton(null, null)).toBe(false);
    expect(showUpdateButton(st({ available: false }), null)).toBe(false);
  });
});

describe('Later is remembered per browser', () => {
  beforeEach(() => { localStorage.clear(); });
  it('stores the skipped version', () => {
    expect(skippedVersion()).toBeNull();
    skipVersion('0.2.0');
    expect(skippedVersion()).toBe('0.2.0');
  });
});

describe('cleanNotes: release-please notes read cleanly in the dialog', () => {
  const raw = `## [0.1.2](https://github.com/o/r/compare/v0.1.1...v0.1.2) (2026-12-01)


### Fixed

* limit warnings look right ([#18](https://github.com/o/r/issues/18)) ([1523689](https://github.com/o/r/commit/15236890fd8a))
* the side panel's resize no longer gets stuck ([#17](https://github.com/o/r/issues/17)) ([f87cd7d](https://github.com/o/r/commit/f87cd7d54c90))

---
**Run this version:** in \`docker-compose.yml\` use \`image: ghcr.io/x:0.1.2\` instead of \`build: .\`, then \`docker compose up -d\`
— or \`git checkout v0.1.2 && sh start.sh\`.
`;
  it('drops the version heading, the PR / commit links and the run-this-version footer; keeps the sections and items', () => {
    expect(cleanNotes(raw)).toBe('### Fixed\n\n* limit warnings look right (#18)\n* the side panel\'s resize no longer gets stuck (#17)');
  });
  it('decodes the HTML entities GitHub leaves in release notes (&gt;99% reads >99%)', () => {
    expect(cleanNotes('* never shows 100% while another has some (&gt;99%) &lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;')).toBe(`* never shows 100% while another has some (>99%) <b> & "x" 'y'`);
    expect(cleanNotes('&amp;gt;')).toBe('&gt;');
  });
  it('keeps the text of any other link and leaves plain notes alone', () => {
    expect(cleanNotes('* see [the docs](https://x.y/z) now')).toBe('* see the docs now');
    expect(cleanNotes('* plain')).toBe('* plain');
  });
});

describe('updateOutcome: what to tell after Update now, once the dashboard is back', () => {
  const run = (state: 'running' | 'ok' | 'failed', at: number) => ({ state, at, message: state === 'failed' ? 'git pull failed' : 'Updated', version: '0.2.0', step: 4, total: 4 });
  it('nothing unless this browser started an update', () => { expect(updateOutcome(null, run('ok', 10))).toBeNull(); });
  it('nothing while it runs, or from an older run', () => {
    expect(updateOutcome(5, run('running', 10))).toBeNull();
    expect(updateOutcome(50, run('ok', 10))).toBeNull();
    expect(updateOutcome(5, null)).toBeNull();
  });
  it('the result of the run this browser started', () => {
    expect(updateOutcome(5, run('ok', 10))).toEqual({ ok: true, text: 'Agent Monitor updated to v0.2.0' });
    expect(updateOutcome(5, run('failed', 10))).toEqual({ ok: false, text: 'The update did not finish: git pull failed' });
  });
});

describe('useUpdateProgress: the live state of an update started here', () => {
  it('polls the status and the console; an unreachable server reads as restarting; stops when the run is over', async () => {
    vi.useFakeTimers();
    let down = false, state: 'running' | 'ok' = 'running';
    const t0 = Date.now();
    const api = {
      updateStatus: vi.fn(async () => { if (down) throw new Error('fetch failed'); return { lastRun: { state, at: t0 + 10, message: 'Building and restarting', version: '0.2.0', step: 3, total: 4 } } as never; }),
      updateLog: vi.fn(async () => ({ lines: ['▸ Checking', 'built'] })),
    };
    const { result } = renderHook(() => useUpdateProgress(api, t0));
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current).toMatchObject({ offline: false, log: ['▸ Checking', 'built'], lastRun: { step: 3 } });
    down = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current?.offline).toBe(true);
    down = false; state = 'ok';
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current).toMatchObject({ offline: false, lastRun: { state: 'ok' } });
    const calls = api.updateStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.updateStatus.mock.calls.length).toBe(calls);
    vi.useRealTimers();
  });
  it('does nothing while no update was started', () => {
    const api = { updateStatus: vi.fn(), updateLog: vi.fn() };
    const { result } = renderHook(() => useUpdateProgress(api as never, null));
    expect(result.current).toBeNull();
    expect(api.updateStatus).not.toHaveBeenCalled();
  });
});

describe('useUpdateProgress gives up waiting', () => {
  it('after 15 minutes with no result it reports stalled and stops polling', async () => {
    vi.useFakeTimers();
    const t0 = Date.now();
    const api = { updateStatus: vi.fn(async () => ({ lastRun: { state: 'running', at: t0, message: 'Downloading', version: '0.1.2', step: 2, total: 4 } }) as never), updateLog: vi.fn(async () => ({ lines: [] })) };
    const { result } = renderHook(() => useUpdateProgress(api, t0));
    await act(async () => { await vi.advanceTimersByTimeAsync(15 * 60_000 + 2000); });
    expect(result.current?.stalled).toBe(true);
    const n = api.updateStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(api.updateStatus.mock.calls.length).toBe(n);
    vi.useRealTimers();
  });
});

describe('a desktop notice once per new version', () => {
  beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } });
  const st = (over: Partial<UpdateStatus> = {}) => ({ installed: '0.5.4', enabled: true, checkedAt: 1, error: null, available: true, command: 'x', latest: { version: '0.5.5', notes: '', url: 'u', publishedAt: '' }, ...over }) as UpdateStatus;
  it('announces a newer version once; not again after it was announced, not when nothing is available', () => {
    expect(updateToAnnounce(st())).toBe('0.5.5');
    markAnnounced('0.5.5');
    expect(updateToAnnounce(st())).toBeNull();
    expect(updateToAnnounce(st({ latest: { version: '0.5.6', notes: '', url: 'u', publishedAt: '' } }))).toBe('0.5.6');
    expect(updateToAnnounce(st({ available: false }))).toBeNull();
    expect(updateToAnnounce(null)).toBeNull();
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import type { UpdateStatus } from '@av/shared';
import { showUpdateButton, skippedVersion, skipVersion } from './update';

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

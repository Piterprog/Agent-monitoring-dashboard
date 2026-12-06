import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import { appVersion, newerThan, createUpdateChecker, CHECK_EVERY_MS, checksAllowed } from '../src/update/updateCheck.js';

const URL_LATEST = 'https://api.github.com/repos/Piterprog/Agent-monitoring-dashboard/releases/latest';
const NOW = 1_800_000_000_000;
const release = (over: Record<string, unknown> = {}) => ({ tag_name: 'v0.2.0', body: '## Added\n* x', html_url: 'https://github.com/Piterprog/Agent-monitoring-dashboard/releases/tag/v0.2.0', published_at: '2026-12-02T10:00:00Z', ...over });

/** a fetch stub that records its calls and answers with `res` (a Response or an error to throw) */
function stub(res: () => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return res(); }) as unknown as typeof fetch;
  return { f, calls };
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const checker = (f: typeof fetch, o: { installed?: string; enabled?: boolean } = {}) =>
  createUpdateChecker({ fetch: f, now: () => NOW, installed: o.installed ?? '0.1.2', command: 'git pull && sh start.sh', enabled: () => o.enabled ?? true });

describe('newerThan', () => {
  it('compares x.y.z numerically, with or without a leading v', () => {
    expect(newerThan('0.2.0', '0.1.2')).toBe(true);
    expect(newerThan('v0.1.10', '0.1.9')).toBe(true);
    expect(newerThan('1.0.0', '0.99.99')).toBe(true);
  });
  it('is false for the same or an older version', () => {
    expect(newerThan('0.1.2', '0.1.2')).toBe(false);
    expect(newerThan('0.1.1', '0.1.2')).toBe(false);
  });
  it('is false for pre-releases and tags that are not x.y.z', () => {
    expect(newerThan('0.2.0-rc.1', '0.1.2')).toBe(false);
    expect(newerThan('latest', '0.1.2')).toBe(false);
  });
});

describe('appVersion', () => {
  afterEach(() => { delete process.env.AV_VERSION_OVERRIDE; });
  it('is the root package.json version', () => {
    const root = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(appVersion()).toBe(root.version);
  });
  it('a valid AV_VERSION_OVERRIDE wins (local testing of the update button); an invalid one is ignored', () => {
    process.env.AV_VERSION_OVERRIDE = '0.0.1';
    expect(appVersion()).toBe('0.0.1');
    process.env.AV_VERSION_OVERRIDE = 'banana';
    expect(appVersion()).not.toBe('banana');
  });
});

describe('createUpdateChecker', () => {
  it('off: never calls GitHub', async () => {
    const s = stub(json(release()));
    const c = checker(s.f, { enabled: false });
    const st = await c.check();
    expect(s.calls).toHaveLength(0);
    expect(st.enabled).toBe(false);
    expect(st.latest).toBeNull();
    expect(st.available).toBe(false);
  });

  it('on: one GET to releases/latest with only a generic User-Agent and Accept, and finds a newer release', async () => {
    const s = stub(json(release()));
    const st = await checker(s.f).check();
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].url).toBe(URL_LATEST);
    expect(s.calls[0].init?.method ?? 'GET').toBe('GET');
    expect(s.calls[0].init?.headers).toEqual({ 'User-Agent': 'agent-monitor', Accept: 'application/vnd.github+json' });
    expect(st).toMatchObject({ installed: '0.1.2', enabled: true, available: true, checkedAt: NOW, error: null, command: 'git pull && sh start.sh' });
    expect(st.latest).toEqual({ version: '0.2.0', notes: '## Added\n* x', url: release().html_url, publishedAt: '2026-12-02T10:00:00Z' });
  });

  it('a rate limit or server error is reported and keeps the last good result', async () => {
    let res = json(release());
    const c = checker(((...a: Parameters<typeof fetch>) => stub(res).f(...a)) as typeof fetch);
    await c.check();
    res = json({ message: 'API rate limit exceeded' }, 403);
    const st = await c.check();
    expect(st.error).toMatch(/403/);
    expect(st.latest?.version).toBe('0.2.0');
  });

  it('offline: the error is reported, nothing throws', async () => {
    const s = stub(() => { throw new TypeError('fetch failed'); });
    const st = await checker(s.f).check();
    expect(st.error).toMatch(/fetch failed/);
    expect(st.available).toBe(false);
  });

  it('caps release notes at 8000 chars', async () => {
    const st = await checker(stub(json(release({ body: 'a'.repeat(9000) }))).f).check();
    expect(st.latest?.notes).toHaveLength(8000);
  });

  it('ignores a pre-release or a tag that is not x.y.z', async () => {
    const st = await checker(stub(json(release({ tag_name: 'v0.2.0-rc.1' }))).f).check();
    expect(st.latest).toBeNull();
    expect(st.available).toBe(false);
  });

  it('an installed version newer than GitHub (a dev build) offers nothing', async () => {
    const st = await checker(stub(json(release())).f, { installed: '0.3.0' }).check();
    expect(st.available).toBe(false);
  });

  it('turning the check off hides a found update at once', async () => {
    let on = true;
    const c = createUpdateChecker({ fetch: stub(json(release())).f, now: () => NOW, installed: '0.1.2', command: 'x', enabled: () => on });
    await c.check();
    expect(c.status().available).toBe(true);
    on = false;
    expect(c.status()).toMatchObject({ enabled: false, available: false });
  });
});

describe('how often GitHub is asked', () => {
  it('refreshIfStale asks again only when the last check is older than the limit; never while off', async () => {
    let t = NOW;
    const s = stub(json(release()));
    const c = createUpdateChecker({ fetch: s.f, now: () => t, installed: '0.1.2', command: 'x', enabled: () => true });
    await c.refreshIfStale(3_600_000);
    expect(s.calls).toHaveLength(1);
    t += 30 * 60_000;
    await c.refreshIfStale(3_600_000);
    expect(s.calls).toHaveLength(1);
    t += 31 * 60_000;
    await c.refreshIfStale(3_600_000);
    expect(s.calls).toHaveLength(2);
    const off = stub(json(release()));
    await createUpdateChecker({ fetch: off.f, now: () => t, installed: '0.1.2', command: 'x', enabled: () => false }).refreshIfStale(0);
    expect(off.calls).toHaveLength(0);
  });
  it('the background check runs every 6 hours', () => {
    expect(CHECK_EVERY_MS).toBe(6 * 3_600_000);
  });
});

describe('checksAllowed: no request before the first-start screen has shown the switch', () => {
  const r = (profile: boolean, on: boolean) => ({ getProfile: () => (profile ? { name: 'P', createdAt: 1 } : null), getSettings: () => ({ checkUpdates: on }) });
  it('a fresh install (no profile yet) asks nothing, even with the setting on by default', () => {
    expect(checksAllowed(r(false, true))).toBe(false);
  });
  it('after the intro: as the switch says', () => {
    expect(checksAllowed(r(true, true))).toBe(true);
    expect(checksAllowed(r(true, false))).toBe(false);
  });
});

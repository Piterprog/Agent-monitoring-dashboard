import fs from 'node:fs';
import type { UpdateStatus } from '@av/shared';

/**
 * The installed version and the opt-in GitHub release check.
 * While the user has not turned the check on, nothing here touches the network.
 */
const LATEST_URL = 'https://api.github.com/repos/Piterprog/Agent-monitoring-dashboard/releases/latest';
const HEADERS = { 'User-Agent': 'agent-monitor', Accept: 'application/vnd.github+json' };
/** the background check: every 6 hours (a release is noticed the same day); an open page may ask hourly, see refreshIfStale */
export const CHECK_EVERY_MS = 6 * 3_600_000;
const NOTES_MAX = 8000;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;

let pkgVersion: string | null = null;
/** the root package.json version (release-please keeps it); AV_VERSION_OVERRIDE (x.y.z) wins, for local testing only */
export function appVersion(): string {
  const o = process.env.AV_VERSION_OVERRIDE;
  if (o && SEMVER.test(o)) return o.replace(/^v/, '');
  if (pkgVersion === null) {
    try { pkgVersion = String((JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version?: unknown }).version ?? '0.0.0'); }
    catch { pkgVersion = '0.0.0'; }
  }
  return pkgVersion;
}

const parts = (v: string) => { const m = SEMVER.exec(v.trim()); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
/** a is a newer x.y.z release than b; pre-releases and anything that is not x.y.z are never newer */
export function newerThan(a: string, b: string): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The version checks may ask GitHub: the setting is on and the first-start screen (which shows the switch) is done — a fresh install asks nothing before it. */
export const checksAllowed = (r: { getProfile(): unknown; getSettings(): { checkUpdates: boolean } }): boolean => !!r.getProfile() && r.getSettings().checkUpdates;

export function createUpdateChecker(o: { fetch: typeof fetch; now: () => number; installed: string; command: string; enabled: () => boolean }) {
  let latest: UpdateStatus['latest'] = null, checkedAt: number | null = null, error: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null, running: Promise<UpdateStatus> | null = null;

  const status = (): UpdateStatus => {
    const enabled = o.enabled();
    return { installed: o.installed, enabled, checkedAt, error, latest: enabled ? latest : null,
      available: enabled && !!latest && newerThan(latest.version, o.installed), command: o.command };
  };

  const run = async (): Promise<UpdateStatus> => {
    try {
      const r = await o.fetch(LATEST_URL, { method: 'GET', headers: HEADERS, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
      const j = await r.json() as { tag_name?: unknown; body?: unknown; html_url?: unknown; published_at?: unknown };
      const tag = typeof j.tag_name === 'string' ? j.tag_name.trim() : '';
      latest = SEMVER.test(tag) ? { version: tag.replace(/^v/, ''), notes: typeof j.body === 'string' ? j.body.slice(0, NOTES_MAX) : '',
        url: typeof j.html_url === 'string' ? j.html_url : '', publishedAt: typeof j.published_at === 'string' ? j.published_at : '' } : null;
      error = null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    checkedAt = o.now();
    return status();
  };

  /** one check now (only while the user has it on); concurrent calls share one request */
  const check = (): Promise<UpdateStatus> => {
    if (!o.enabled()) return Promise.resolve(status());
    running ??= run().finally(() => { running = null; });
    return running;
  };

  return {
    status,
    check,
    /** check again when the last answer is older than maxAgeMs (an open page asks this; at most one request per maxAgeMs) */
    refreshIfStale(maxAgeMs: number): Promise<UpdateStatus> {
      if (!o.enabled() || (checkedAt !== null && o.now() - checkedAt < maxAgeMs)) return Promise.resolve(status());
      return check();
    },
    /** check now (when on) and then every CHECK_EVERY_MS */
    start() { if (timer) return; void check(); timer = setInterval(() => { void check(); }, CHECK_EVERY_MS); timer.unref?.(); },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}

export type UpdateChecker = ReturnType<typeof createUpdateChecker>;

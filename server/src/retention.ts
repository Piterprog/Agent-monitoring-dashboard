import type { Repo } from './db/repo.js';

const DAY = 86_400_000;

// 5-hour readings: the forecast, a week of history and the kept days (Analysis marks the hours a limit ran high)
const LIMIT_SAMPLES_KEEP_MS = 8 * DAY;
// weekly readings: the last 8 weekly windows whatever the retention (Analysis → Limit pace compares them)
export const WEEKLY_WINDOWS_KEPT = 8;

export function purgeExpired(repo: Repo, now: number = Date.now(), liveTipKeys: readonly string[] = []) {
  const keepMs = repo.getSettings().retentionDays * DAY;
  repo.pruneLimitSamples(now - Math.max(LIMIT_SAMPLES_KEEP_MS, keepMs), now - WEEKLY_WINDOWS_KEPT * 7 * DAY);
  repo.pruneTipState(now, liveTipKeys);
  return repo.purgeBefore(now - keepMs);
}

/** Purge now and then hourly. Returns a stop function. */
export function startRetention(repo: Repo, now: () => number = Date.now, liveTipKeys: () => readonly string[] = () => []): () => void {
  purgeExpired(repo, now(), liveTipKeys());
  const t = setInterval(() => purgeExpired(repo, now(), liveTipKeys()), 3_600_000);
  t.unref();
  return () => clearInterval(t);
}

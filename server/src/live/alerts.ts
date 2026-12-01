import { MAIN, type LiveAlert, type LiveSession } from '@av/shared';

/** Minutes before an alert; 0 = that kind is off. */
export interface AlertCfg { stuckMin: number; waitMin: number }
export const DEFAULT_ALERTS: AlertCfg = { stuckMin: 10, waitMin: 5 };

/** One card plus what the snapshot leaves out: its last real transcript activity (all parts, never the registry heartbeat). */
export interface AlertSubject {
  session: LiveSession;
  /** newest transcript event of the whole conversation */
  activityAt: number;
  /** newest transcript event per sub-agent id */
  agentActivity: ReadonlyMap<string, number>;
  /** background job tempo (`claude agents`): only `active` is working */
  jobTempo?: string;
}

const MIN = 60_000;
const mins = (ms: number) => Math.max(1, Math.floor(ms / MIN));
/** statuses the card shows as Working or No response — the only ones that can be stuck */
const WORKING = new Set(['running', 'stale']);

/**
 * Stuck and waiting-too-long alerts, from the statuses the cards already show (no second status model):
 * - stuck: the card is Working / No response, yet nothing reached the transcript for `stuckMin` (a background job only
 *   while its tempo is active). A quiet sub-agent of an otherwise busy session alerts on its own; when the whole session
 *   is quiet, its one session alert covers the sub-agents. Idle, closed and waiting sessions never count as stuck.
 * - waiting: Approval needed / Needs input for `waitMin`, counted from when the wait began.
 */
export function computeAlerts(subjects: AlertSubject[], now: number, cfg: AlertCfg): LiveAlert[] {
  const out: LiveAlert[] = [];
  for (const { session: s, activityAt, agentActivity, jobTempo } of subjects) {
    if (cfg.waitMin > 0 && s.status === 'waiting') {
      const since = s.statusSince ?? s.lastEventAt;
      if (now - since >= cfg.waitMin * MIN) {
        const what = s.job?.state === 'blocked' ? 'needs your input' : 'waiting for your approval';
        out.push({ key: `waiting:${s.id}:${since}`, kind: 'waiting', sessionId: s.id, since, text: `${s.name} — ${what} for ${mins(now - since)} min${s.waitingFor ? ` (${s.waitingFor})` : ''}` });
      }
      continue;
    }
    if (cfg.stuckMin <= 0 || !WORKING.has(s.status) || (jobTempo !== undefined && jobTempo !== 'active')) continue;
    const limit = cfg.stuckMin * MIN;
    const since = activityAt || s.lastEventAt || s.startedAt;
    if (now - since >= limit) {
      out.push({ key: `stuck:${s.id}:${since}`, kind: 'stuck', sessionId: s.id, since, text: `${s.name} — no response for ${mins(now - since)} min while working` });
      continue;
    }
    for (const a of s.agents) {
      if (a.id === MAIN || !WORKING.has(a.status)) continue;
      const at = agentActivity.get(a.id) ?? a.startedAt;
      if (now - at < limit) continue;
      const who = `${a.type}${a.description ? ` (${a.description})` : ''}`;
      out.push({ key: `stuck:${s.id}:${a.id}:${at}`, kind: 'stuck', sessionId: s.id, agentId: a.id, since: at, text: `${s.name} — sub-agent ${who}: no response for ${mins(now - at)} min` });
    }
  }
  return out;
}

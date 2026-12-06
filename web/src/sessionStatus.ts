import type { LiveAgent, LiveSession } from '@av/shared';

export type StateKey = 'working' | 'approval' | 'turn' | 'inactive' | 'noresponse' | 'closed';
export interface SessionState { key: StateKey; label: string; icon: string; dot: string; since: number }

const TURN_WINDOW = 2 * 3_600_000;

/** One vocabulary for every view: what is this session doing, in plain words. */
export function sessionState(s: LiveSession, now: number): SessionState {
  const since = s.statusSince ?? s.lastEventAt;
  switch (s.status) {
    case 'running': return { key: 'working', label: 'Working', icon: '●', dot: 'running', since };
    case 'waiting': return { key: 'approval', label: s.job?.state === 'blocked' ? `Needs you${s.waitingFor ? ` · ${s.waitingFor}` : ''}` : s.permissionAsk?.tool === 'AskUserQuestion' ? 'Needs you · a question' : s.waitingFor ? `Approval needed · ${s.waitingFor}` : 'Approval needed', icon: '◆', dot: 'waiting', since };
    case 'stale': return { key: 'noresponse', label: 'No response', icon: '?', dot: 'stale', since };
    case 'ended': return { key: 'closed', label: 'Closed', icon: '■', dot: 'ended', since };
    default: return now - since < TURN_WINDOW
      ? { key: 'turn', label: 'Completed', icon: '↩', dot: 'turn', since }
      : { key: 'inactive', label: 'Idle', icon: '○', dot: 'idle', since };
  }
}

export const isActiveSession = (s: LiveSession, now: number) => ['working', 'approval', 'turn', 'noresponse'].includes(sessionState(s, now).key);
export const STATE_ORDER: Record<StateKey, number> = { approval: 0, working: 1, turn: 2, noresponse: 3, inactive: 4, closed: 5 };

/** The status dot to draw for an agent: the main agent shows the session's human state; sub-agents their own status. */
export const dotFor = (s: LiveSession, a: Pick<LiveAgent, 'id' | 'status'>, now: number): string => (a.id === 'main' ? sessionState(s, now).dot : a.status);

/** Claude Code's own subtitles (`claude agents`) for its bands. */
export const CC_HINT = {
  you: 'Sessions that have a question or need your decision land here',
  work: 'Sessions at work, even after you exit',
  quiet: 'Finished sessions wait here for you to review',
} as const;

/** Three groups, named and ordered as in `claude agents`: Needs input, Working, Completed.
 *  "Needs input" is the group; a session in it that asks a question says "Needs you" (Claude Code's row word). */
export type Bucket = 'you' | 'work' | 'quiet';
export const BUCKETS: { key: Bucket; label: string; icon: string }[] = [
  { key: 'you', label: 'Needs input', icon: '◆' },
  { key: 'work', label: 'Working', icon: '●' },
  { key: 'quiet', label: 'Completed', icon: '○' },
];
export function bucketOf(s: LiveSession, now: number): Bucket {
  const k = sessionState(s, now).key;
  // same three groups as `claude agents`: needs input / working / completed (a finished turn is completed)
  return k === 'approval' ? 'you' : k === 'working' || k === 'noresponse' ? 'work' : 'quiet';
}

/** Finer groups for the Agents tab: the "completed" bucket is split so open, long-idle and closed sessions never look the same. */
export type GroupKey = 'you' | 'work' | 'ready' | 'idle' | 'closed';
export const GROUPS: { key: GroupKey; label: string; icon: string; hint: string }[] = [
  { key: 'you', label: 'Needs input', icon: '◆', hint: CC_HINT.you },
  { key: 'work', label: 'Working', icon: '●', hint: CC_HINT.work },
  { key: 'ready', label: 'Completed · open', icon: '↩', hint: 'Finished its turn; still open — continue any time' },
  { key: 'idle', label: 'Idle · open 2h+', icon: '○', hint: 'Still open in a terminal or the background, but unused for 2 hours or more' },
  { key: 'closed', label: 'Closed', icon: '■', hint: 'No process any more — kept in Sessions' },
];
export function groupOf(s: LiveSession, now: number): GroupKey {
  const k = sessionState(s, now).key;
  return k === 'approval' ? 'you' : k === 'working' || k === 'noresponse' ? 'work' : k === 'turn' ? 'ready' : k === 'inactive' ? 'idle' : 'closed';
}

/** A titled block of sessions on the Graph: a status group. */
export interface Section { key: string; label: string; icon: string; hint: string; cls: string; sessions: LiveSession[] }
/** Group sessions into sections; the sessions keep the order they are given in. Empty sections are left out. */
export type Sectioner = (sessions: LiveSession[], now: number) => Section[];

/** The status sections (GROUPS): Needs input, Working, Completed · open, Idle · open 2h+, Closed. */
export const statusSections: Sectioner = (sessions, now) => GROUPS
  .map(g => ({ ...g, cls: `g-${g.key}`, sessions: sessions.filter(s => groupOf(s, now) === g.key) }))
  .filter(g => g.sessions.length);

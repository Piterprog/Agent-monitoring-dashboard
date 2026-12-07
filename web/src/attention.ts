import type { LiveAlert, LiveSession } from '@av/shared';

export type AttKind = 'approval' | 'turn';
export interface AttItem { session: LiveSession; kind: AttKind; since: number }
export interface AttNote { sessionId: string; name: string; kind: AttKind; reminder: boolean; since: number }

const TURN_WINDOW = 2 * 3_600_000;

/** Who needs the user: approvals (waiting) first, then sessions that recently finished and wait for a reply. */
export function attentionList(sessions: LiveSession[], now: number): AttItem[] {
  const items: AttItem[] = [];
  for (const s of sessions) {
    const since = s.statusSince ?? s.lastEventAt;
    if (s.status === 'waiting') items.push({ session: s, kind: 'approval', since });
    else if (s.status === 'idle' && now - since < TURN_WINDOW) items.push({ session: s, kind: 'turn', since });
  }
  return items.sort((a, b) => (a.kind === b.kind ? a.since - b.since : a.kind === 'approval' ? -1 : 1));
}

/** Decides which notifications to fire. Mutates `prev` (last seen status + last notification time per session). */
export function attentionChanges(prev: Map<string, { status: string; notifiedAt: number }>, sessions: LiveSession[], now: number,
  o: { approval: boolean; finished: boolean; remindMs: number }): AttNote[] {
  const out: AttNote[] = [];
  for (const s of sessions) {
    const p = prev.get(s.id);
    const since = s.statusSince ?? s.lastEventAt;
    if (!p) { prev.set(s.id, { status: s.status, notifiedAt: s.status === 'waiting' ? now : 0 }); continue; }
    const changed = p.status !== s.status;
    if (s.status === 'waiting' && o.approval) {
      if (changed) { out.push({ sessionId: s.id, name: s.name, kind: 'approval', reminder: false, since }); p.notifiedAt = now; }
      else if (o.remindMs > 0 && now - p.notifiedAt >= o.remindMs) { out.push({ sessionId: s.id, name: s.name, kind: 'approval', reminder: true, since }); p.notifiedAt = now; }
    } else if (s.status === 'idle' && changed && (p.status === 'running' || p.status === 'stale') && o.finished) {
      out.push({ sessionId: s.id, name: s.name, kind: 'turn', reminder: false, since }); p.notifiedAt = now;
    }
    p.status = s.status;
  }
  return out;
}

/**
 * Stuck / waiting-too-long alerts to show now: each key once per tab. Alerts already there when the tab opens are only
 * remembered (you are looking at the dashboard; the host notifier may have shown them). A kind that is off is skipped.
 */
export function alertChanges(seen: { ready: boolean; keys: Set<string> }, alerts: LiveAlert[], on: { stuck: boolean; waiting: boolean }): LiveAlert[] {
  const out: LiveAlert[] = [];
  for (const a of alerts) {
    if (seen.keys.has(a.key)) continue;
    seen.keys.add(a.key);
    if (seen.ready && on[a.kind]) out.push(a);
  }
  seen.ready = true;
  if (seen.keys.size > 1000) { const live = new Set(alerts.map(a => a.key)); for (const k of seen.keys) if (!live.has(k)) seen.keys.delete(k); }
  return out;
}

/** a desktop notification's words: what the session needs, as its card says it (a question is not an approval) */
export function noteText(n: AttNote, s?: LiveSession): { title: string; body: string } {
  const open = 'Click to open Agent Monitor';
  if (n.kind === 'turn') return { title: `↩ ${n.name} completed — waiting for your next message`, body: n.reminder ? 'Still waiting — reminder from Agent Monitor' : open };
  const q = s?.job?.state === 'blocked', ask = s?.permissionAsk?.tool === 'AskUserQuestion';
  const title = q ? `◆ ${n.name} needs you` : ask ? `◆ ${n.name} asks you a question` : `◆ ${n.name} needs your approval`;
  return { title, body: n.reminder ? 'Still waiting — reminder from Agent Monitor' : (!ask && s?.waitingFor && s.waitingFor !== 'permission prompt' ? s.waitingFor : open) };
}

export const alertTitle = (a: LiveAlert) => (a.kind === 'stuck' ? '⚠ An agent seems stuck' : '⏱ Still waiting for you');

/**
 * What this tab tells the server (POST /api/presence) so the host notifier (helper/notify.mjs) does not double up:
 * at most every 10 s, and only while the tab is in view or shows desktop notifications itself.
 */
export function presenceReport(last: { at: number }, now: number, p: { visible: boolean; notify: boolean }): { visible: boolean; notify: boolean } | null {
  if (!p.visible && !p.notify) return null;
  if (now - last.at < 10_000) return null;
  last.at = now;
  return p;
}
export function sendPresence(p: { visible: boolean; notify: boolean }): void {
  void fetch('/api/presence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).catch(() => {});
}

let ctx: AudioContext | null = null;
export function chime(kind: AttKind) {
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime;
    (kind === 'approval' ? [880, 660, 880] : [660, 880]).forEach((f, i) => {
      const o = ctx!.createOscillator(), g = ctx!.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + i * 0.16); g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.16 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.15);
      o.connect(g).connect(ctx!.destination); o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.16);
    });
  } catch { /* audio unavailable */ }
}

/** One chime per event across every open tab: the first tab to claim `key` (in localStorage) plays it; a hidden tab
 *  waits a moment so a tab you can see goes first. Returns whether this tab played it. */
export function chimeOnce(kind: AttKind, key: string, visible = typeof document === 'undefined' || document.visibilityState === 'visible',
  play: (k: AttKind) => void = chime, wait: (fn: () => void) => void = fn => setTimeout(fn, 400)): void {
  const claim = () => {
    try {
      const k = `av.chimed:${key}`, at = Number(localStorage.getItem(k) ?? 0), now = Date.now();
      if (now - at < 10_000) return;
      localStorage.setItem(k, String(now));
    } catch { /* no storage: every tab may chime */ }
    play(kind);
  };
  if (visible) claim(); else wait(claim);
}

/** Items the viewer has not cleared from the bell (key = session:kind:since, so a new turn or wait shows again). */
export function notDismissed<T extends { session: { id: string }; kind: string; since: number }>(items: T[], dismissed: Set<string>): T[] {
  return items.filter(i => !dismissed.has(`${i.session.id}:${i.kind}:${i.since}`));
}

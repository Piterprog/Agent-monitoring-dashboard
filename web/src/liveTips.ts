import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * The one tip under the live "Thinking…" line, as Claude Code shows its own (those are not written anywhere the dashboard
 * can read). A tip tied to a habit is shown only while the Library does not see you doing it; general ones fill in.
 */
export const LIVE_TIPS: { text: string; habit?: string }[] = [
  { text: 'Compact at a clean breakpoint: /compact keep the plan and open TODOs', habit: 'compact-manual' },
  { text: 'Between unrelated tasks, /clear gives Claude a fresh context', habit: 'clear' },
  { text: 'Plan first: pick “Plan only” under Permissions, or Shift+Tab in the terminal', habit: 'plan-mode' },
  { text: 'See what fills the context with /context', habit: 'context' },
  { text: 'Put what Claude cannot find out by itself in CLAUDE.md — /init starts one', habit: 'claude-md' },
  { text: 'Not every task needs Opus: Sonnet or Haiku for the simple ones, /model to switch', habit: 'model-mix' },
  { text: 'Come back to an earlier session where it left off with /resume', habit: 'resume' },
  { text: 'Ask for a review before you commit: /review', habit: 'review' },
  { text: 'Hand a wide search to a sub-agent: its reading stays out of your context', habit: 'subagents' },
  { text: 'Ask Claude to run the tests after a change, so it checks its own work', habit: 'tests' },
  { text: 'See your 5-hour and weekly limits with /usage', habit: 'usage' },
  { text: 'Let routine edits through: “Accept edits” under Permissions, or Shift+Tab', habit: 'modes' },
  { text: 'Undo Claude’s last changes with /rewind' },
  { text: 'Approve a command for good with /permissions' },
  { text: 'Write while Claude works: your message waits and goes when it finishes' },
  { text: 'More in Library: guides and recipes for Claude Code' },
];

const hash = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** the tip for one message (the same message keeps it); `doing` = the habits you have, undefined while unknown */
export function liveTip(id: string, doing: Set<string> | undefined): string {
  const open = doing ? LIVE_TIPS.filter(t => t.habit && !doing.has(t.habit)) : [];
  const pool = open.length ? open : LIVE_TIPS.filter(t => !t.habit);
  return pool[hash(id) % pool.length]!.text;
}

// the habits you have, from the Library report: asked once per 10 minutes for every open chat
let cache: { at: number; doing: Set<string> } | undefined, pending: Promise<void> | undefined;
const TTL = 10 * 60_000;

export function useDoingHabits(): Set<string> | undefined {
  const [doing, setDoing] = useState(cache?.doing);
  useEffect(() => {
    let on = true;
    if (cache && Date.now() - cache.at < TTL) { setDoing(cache.doing); return; }
    pending ??= Promise.resolve().then(() => api.tipLibrary()).then(r => { // a failure (or no Library) leaves the general tips
      cache = { at: Date.now(), doing: new Set(Object.entries(r.habits ?? {}).filter(([, h]) => h.doing).map(([k]) => k)) };
    }).catch(() => {}).finally(() => { pending = undefined; });
    void pending.then(() => { if (on && cache) setDoing(cache.doing); });
    return () => { on = false; };
  }, []);
  return doing;
}

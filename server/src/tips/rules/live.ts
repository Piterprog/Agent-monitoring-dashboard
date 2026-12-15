import type { Forecast } from '@av/shared';
import { isOpen, type TipContext, type TipHit } from '../context.js';

const opus = (m?: string) => !!m && /opus/i.test(m);
const SEARCH_AGENT = /^(explore|search|searcher|.*-search|.*-explorer)$/i;

/** Rules that read only the live cards: cheap, run on every snapshot. */
export function liveRules(c: TipContext): TipHit[] {
  const out: TipHit[] = [];
  for (const s of c.sessions) {
    if (!isOpen(s) || s.status === 'waiting') continue;
    // ctx-high: the window is nearly full; at ≤ 10% with the turn finished it is the moment to compact
    if (typeof s.contextLeftPct === 'number' && s.contextLeftPct <= 25) {
      const used = 100 - Math.round(s.contextLeftPct);
      const urgent = s.contextLeftPct <= 10 && s.status === 'idle';
      out.push({ rule: 'ctx-high', subject: s.id, sessionId: s.id, episode: String(s.compaction?.at ?? 0), urgent,
        why: urgent ? `Context ${used}% full and the turn just finished: a good point to compact before Claude Code does it mid-task`
          : `Context ${used}% full. Compacting at a breakpoint keeps what matters; the automatic one may come mid-task` });
    }
    // agents-cheap-search: search agents running on Opus (Explore inherits the main model)
    const search = s.agents.filter(a => SEARCH_AGENT.test(a.type) && opus(a.model));
    if (search.length >= 3) {
      out.push({ rule: 'agents-cheap-search', subject: s.id, sessionId: s.id, episode: '0',
        why: `${search.length} search sub-agents (${[...new Set(search.map(a => a.type))].join(', ')}) ran on Opus in this session. Searching rarely needs Opus; Haiku is much lighter on your limits` });
    }
  }
  // model-limit-pressure: a limit runs out before its reset and Opus does most of the work.
  // Same floor as the "runs out before reset" warning (limitWarnings.ts): early in a window a few readings make a steep,
  // noisy forecast, so under 50% used (or on stale data) it is no reason for an urgent tip
  const fc = c.limits?.stale ? undefined : c.limits?.forecast;
  const tight = (['fiveHour', 'sevenDay'] as const).find(w => { const f = fc?.[w] as Forecast | undefined;
    return !!f && !('insufficient' in f) && f.beforeReset && !!f.runsOutAt && (c.limits?.[w]?.usedPct ?? 0) >= 50; });
  const liveOpus = c.sessions.filter(s => s.status === 'running').map(s => opus(s.model));
  const share = Math.max(c.history?.opusShare7d ?? 0, liveOpus.length ? liveOpus.filter(Boolean).length / liveOpus.length : 0);
  if (tight && share >= 0.5) {
    const win = c.limits![tight]!;
    out.push({ rule: 'model-limit-pressure', subject: '*', episode: `${tight}:${win.resetsAt}`, urgent: true,
      why: `Your ${tight === 'fiveHour' ? 'session (5-hour)' : 'weekly'} limit is on pace to run out before it resets, and Opus takes ${Math.round(share * 100)}% of your usage. Opus plans, Sonnet executes: the limit lasts longer` });
  }
  return out;
}

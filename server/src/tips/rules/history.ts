import { isOpen, scaled, type TipContext, type TipHit } from '../context.js';

const day = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Rules over DB aggregates (and the approvals counted live). */
export function historyRules(c: TipContext): TipHit[] {
  const out: TipHit[] = [];
  // allow-rule: the same command asked for approval again and again (counted from the hook, 7 days)
  for (const [prefix, n] of c.asks) {
    if (n < 5) continue;
    out.push({ rule: 'allow-rule', subject: prefix, episode: prefix, action: { kind: 'command', text: `Bash(${prefix} *)` },
      why: `\`${prefix}\` asked for approval ${n} times this week. Add this allow rule (Add rule here, or /permissions) and it stops asking` });
  }
  const h = c.history;
  if (!h) return out;
  for (const s of c.sessions) {
    if (!isOpen(s)) continue;
    const comp = h.compactions.get(s.id) ?? 0;
    if (comp >= 2) out.push({ rule: 'ctx-churn', subject: s.id, sessionId: s.id, episode: String(comp),
      why: `This session was compacted automatically ${comp} times. Each summary loses detail; a written progress file and a fresh start keep all of it` });
    const burst = h.searchBursts.get(s.id) ?? 0;
    if (burst >= 60) out.push({ rule: 'agents-parallel', subject: s.id, sessionId: s.id, episode: '0',
      why: `The main conversation made ${burst} searches and reads for one prompt, all on your main model. Parallel sub-agents on a lighter model finish sooner and use less of your limits` });
    const fr = h.friction.get(s.id);
    if (fr && fr.interrupts + fr.denied >= 2 && fr.edits >= 10) out.push({ rule: 'plan-mode', subject: s.id, sessionId: s.id, episode: '0',
      why: `${fr.interrupts + fr.denied} stops or denials across ${fr.edits} edits in this session. Agreeing on a plan first saves the back-and-forth` });
    const te = h.toolErrors.get(s.id);
    if (te && te.n >= 3) out.push({ rule: 'tool-errors', subject: s.id, sessionId: s.id, episode: te.tool,
      why: `${te.tool} failed ${te.n} times in a row in this session` });
  }
  // model-mix: almost only Opus, with many short sessions that rarely need it
  if (h.opusShare7d >= 0.9 && h.shortSessions7d >= scaled(5, 7, Math.min(7, h.windowDays))) {
    out.push({ rule: 'model-mix', subject: '*', episode: day(c.now),
      why: `Opus took ${Math.round(h.opusShare7d * 100)}% of your usage this week (weighted by cost), including ${h.shortSessions7d} short sessions. Sonnet handles everyday coding; keep Opus for the hard parts` });
  }
  return out;
}

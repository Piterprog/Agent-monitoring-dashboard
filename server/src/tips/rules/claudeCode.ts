import type { TipContext, TipHit } from '../context.js';

/** A newer Claude Code is out (update check on): one tip per release, with what is new in the user's words. */
export function claudeCodeRules(c: TipContext): TipHit[] {
  const n = c.claudeCode;
  if (!n?.enabled || !n.installed || !n.latest || n.behind < 1) return [];
  const first = n.releases[0]?.notes.find(x => /^added\b/i.test(x)) ?? n.releases[0]?.notes[0];
  const what = first ? ` New: ${first.replace(/\.$/, '')}.` : '';
  return [{ rule: 'cc-update', subject: '*', episode: n.latest,
    why: `You run ${n.installed}; ${n.latest} is out (${n.behind}${n.more ? '+' : ''} newer release${n.behind === 1 && !n.more ? '' : 's'}).${what} The Tips tab lists the rest` }];
}

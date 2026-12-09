import type { SessionBranch } from '@av/shared';
import { fmtWhen, ktok, modelLabel, permLabel, usd } from '../format';
import { useCostVisible } from '../plan';

/** Which model a session / agent is currently talking to (latest request), with its reasoning effort when it is not the usual medium. */
export function ModelBadge({ model, fast, effort }: { model?: string; fast?: boolean; effort?: string }) {
  if (!model) return null;
  const { name, family } = modelLabel(model);
  const eff = effort && effort !== 'medium' ? effort : '';
  return (
    <span className={`mbadge m-${family}`} title={`Model of the latest request: ${model}${effort ? ` · effort ${effort}` : ''}${fast ? ' · fast mode' : ''}`}>
      {name}{eff && <i className="meff"> · {eff}</i>}{fast && <b>⚡</b>}
    </span>
  );
}

/** This session is a copy made by the dashboard chat while the original was open — shown only when the original is not known here (otherwise the copy is a branch of it). */
export function ForkBadge({ of }: { of: string }) {
  return <span className="forkbadge" title={`Fork of “${of}” — made when you chatted while the original was open in a terminal`}>⑂ fork</span>;
}

/** Remote Control is on: the session can be continued at claude.ai/code or in the Claude app (its link in the tooltip) */
export function RemoteBadge({ url }: { url?: string }) {
  if (!url) return null;
  return <span className="bgbadge rcbadge" title={`Remote Control on — continue it on your phone or at ${url}`}>Remote</span>;
}

const BRANCH_STATE: Record<string, string> = { running: 'working', waiting: 'needs you', idle: 'completed', stale: 'no response', ended: 'closed' };

/** A branch with no requests of its own: the copy was made, but every line in it repeats the original's history (or the chat never got a reply). */
export const branchEmpty = (b: SessionBranch) => !b.tokens && !b.costUsd && !b.cacheReadTokens;
export const BRANCH_EMPTY = 'no messages of its own';

/** One line per dashboard chat branch: short id, status (live only), when it started, its own tokens and $ (when shown). */
export function branchLine(b: SessionBranch, showCost = true): string {
  const started = fmtWhen(b.startedAt, Date.now(), true);
  return [b.id.slice(0, 8), ...(b.status ? [BRANCH_STATE[b.status] ?? b.status] : []), `started ${started}`, ...(branchEmpty(b) ? [BRANCH_EMPTY] : [`${ktok(b.tokens)} tokens`, ...(showCost ? [usd(b.costUsd)] : [])])].join(' · ');
}

export function branchesTitle(branches: SessionBranch[], showCost = true): string {
  return `Dashboard chat branches of this conversation — the chat continued it in a copy while it was open in a terminal. Their tokens${showCost ? ' and $' : ''} are already in the totals.\n${branches.map(b => '⑂ ' + branchLine(b, showCost)).join('\n')}`;
}

/** This conversation was continued from the dashboard chat in branches (copies Claude Code made); they are part of this card. */
export function BranchChip({ branches }: { branches?: SessionBranch[] }) {
  const showCost = useCostVisible();
  if (!branches?.length) return null;
  return <span className="forkbadge brchip" title={branchesTitle(branches, showCost)}>⑂ {branches.length} chat</span>;
}

/** The Claude Code permission mode the session runs in (auto mode, accept edits, plan, bypass). Default mode shows nothing. */
export function PermBadge({ mode }: { mode?: string }) {
  const p = permLabel(mode);
  if (!p) return null;
  const tip: Record<string, string> = {
    'auto mode': 'Auto mode — Claude decides which actions are safe to run without asking',
    'accept edits': 'Accept edits — file edits run without asking',
    'plan mode': 'Plan mode — Claude only plans, it does not change anything',
    'bypass permissions': 'Bypass permissions — every action runs without asking',
    "don't ask": "Don't ask — anything that would need approval is refused",
    'manual mode': 'Manual mode — Claude asks before each action that needs approval',
  };
  // Claude Code's own symbols: ⏸ for manual and plan, ⏵⏵ for the modes that run on their own
  const sym = p.text === 'manual mode' || p.text === 'plan mode' ? '⏸ ' : '⏵⏵ ';
  return <span className={`permbadge p-${p.tone}`} title={tip[p.text]}>{sym}{p.text}</span>;
}

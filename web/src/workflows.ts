import type { WorkflowRun } from '@av/shared';
import { ktok } from './format';

/** a finished run stays on its card this long (like Claude Code's own list), then only the panel shows it */
export const RUN_KEEP_MS = 30 * 60_000;

export const RUN_STATUS: Record<WorkflowRun['status'], string> = { running: 'Running', completed: 'Completed', killed: 'Stopped', failed: 'Failed', stopped: 'Ended with its session' };

/** the phase a run is in: the first one not done yet (else the last) */
export function currentPhase(r: WorkflowRun): { index: number; title: string } | null {
  if (!r.phases.length) return null;
  // the first phase with agents still at work; a declared phase that was skipped (no agents) never counts as current
  let index = r.phases.findIndex(p => p.total > 0 && p.done < p.total);
  if (index === -1) {
    // all started phases are through: the next declared one (about to start), else the last one
    let last = -1; r.phases.forEach((p, i) => { if (p.total > 0) last = i; });
    index = Math.min(last + 1, r.phases.length - 1);
  }
  return { index, title: r.phases[index].title };
}

/** the runs a card shows: running ones, and ones that ended a short while ago */
export function cardRuns(list: WorkflowRun[] | undefined, now: number): WorkflowRun[] {
  return (list ?? []).filter(r => r.status === 'running' || (r.endedAt !== undefined && now - r.endedAt < RUN_KEEP_MS));
}

/** "◇ audit · 2/3 Verify · 5/7" on the card; the tooltip has every phase */
export function runChip(r: WorkflowRun): { chip: string; label: string } {
  const ph = currentPhase(r);
  const phase = ph ? ` · ${ph.index + 1}/${r.phases.length} ${ph.title}` : '';
  if (r.status !== 'running') {
    const mark = r.status === 'completed' ? '✓' : '✕';
    return { chip: `◇ ${r.name} ${mark}`, label: `Workflow ${r.name}: ${RUN_STATUS[r.status].toLowerCase()}, ${r.agentsDone} of ${r.agents} agents done` };
  }
  return { chip: `◇ ${r.name}${phase} · ${r.agentsDone}/${r.agents}`, label: `Workflow ${r.name}: running${ph ? `, phase ${ph.index + 1} of ${r.phases.length} (${ph.title})` : ''}, ${r.agentsDone} of ${r.agents} agents done` };
}

export function runTip(r: WorkflowRun): string {
  return [`Workflow ${r.name} · ${RUN_STATUS[r.status]}`, ...r.phases.map((p, i) => `${i + 1}. ${p.title}  ${p.done}/${p.total}${p.running ? ` · ${p.running} running` : ''}`),
    `${r.agents} agent${r.agents === 1 ? '' : 's'} · ${ktok(r.tokens)} tokens · ${r.toolCalls} tool calls`, ...(r.error ? [r.error] : [])].join('\n');
}

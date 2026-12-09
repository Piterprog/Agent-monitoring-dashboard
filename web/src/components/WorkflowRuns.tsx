import type { LiveAgent, LiveSession, WorkflowRun } from '@av/shared';
import { agoShort, ktok, toolName } from '../format';
import { RUN_STATUS } from '../workflows';
import '../styles/workflows.css';

const STATE: Record<string, { mark: string; word: string }> = {
  running: { mark: '●', word: 'running' }, waiting: { mark: '◆', word: 'waiting' }, done: { mark: '✓', word: 'done' },
  stale: { mark: '?', word: 'no response' }, ended: { mark: '–', word: 'ended' }, idle: { mark: '○', word: 'idle' },
};
const shortModel = (m?: string) => (m ? m.replace(/^claude-/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-/g, ' ') : '');
const dur = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`);

/**
 * Claude Code's Workflow runs of a session, like its own progress view: per run its status, then each phase with done / total
 * and the agents in it (label · model · tokens · time). An agent row opens that agent. Only names, counts and states.
 */
export function WorkflowRuns({ session, now, onOpenAgent }: { session: LiveSession; now: number; onOpenAgent?: (agentId: string) => void }) {
  const runs = session.workflows ?? [];
  if (!runs.length) return null;
  return <div className="wfruns">{runs.map(r => <Run key={r.id} run={r} agents={session.agents.filter(a => a.workflowRun === r.id)} now={now} onOpenAgent={onOpenAgent} />)}</div>;
}

function Run({ run: r, agents, now, onOpenAgent }: { run: WorkflowRun; agents: LiveAgent[]; now: number; onOpenAgent?: (agentId: string) => void }) {
  // a run that is not running and has no end of its own shows no time (never one that keeps growing)
  const took = r.endedAt !== undefined ? r.endedAt - r.startedAt : r.status === 'running' ? now - r.startedAt : null;
  return <section className={`wfrun ${r.status}`} aria-label={`Workflow ${r.name}`}>
    <header className="wf-h">
      <span className="wf-name" title={r.name}>◇ {r.name}</span>
      <span className={`wf-st ${r.status}`}>{RUN_STATUS[r.status]}</span>
      <span className="wf-sum">{r.agentsDone}/{r.agents} agents · {ktok(r.tokens)} tokens · {r.toolCalls} tool calls{r.startedAt && took !== null ? ` · ${dur(Math.max(0, took))}` : ''}</span>
    </header>
    {r.error && <div className="wf-err" role="note">{r.error}</div>}
    <ol className="wf-phases">
      {r.phases.map((p, i) => {
        const mine = agents.filter(a => a.workflowPhase === p.title).sort((a, b) => a.startedAt - b.startedAt);
        // a run that stopped: a phase whose agents did not all hand back is 'stopped', never ✓
        const state = p.total && p.done === p.total ? 'done' : r.status !== 'running' && p.total ? 'stopped' : p.total ? 'on' : 'todo';
        return <li key={p.title} className={`wf-ph ${state}`}>
          <div className="wf-ph-h">
            <span className="wf-ph-n">{state === 'done' ? '✓' : state === 'stopped' ? '–' : i + 1}</span>
            <span className="wf-ph-t">{p.title}</span>
            {p.total > 0 && <span className="wf-ph-c">{p.done}/{p.total}</span>}
          </div>
          {p.total > 0 && <div className="wf-bar" role="progressbar" aria-label={`${p.title}: agents done`} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-valuetext={`${p.done} of ${p.total} done`}><i style={{ width: `${(p.done / p.total) * 100}%` }} /></div>}
          {mine.length > 0 && <ul className="wf-agents" aria-label={`${p.title} agents`}>
            {mine.map(a => {
              const st = STATE[a.status] ?? STATE.running;
              // the clock runs only for an agent at work in a running run
              const t = (a.endedAt ?? (a.status === 'running' && r.status === 'running' ? now : a.last?.ts ?? a.startedAt)) - a.startedAt;
              const line = <>
                <span className={`wf-a-st ${a.status}`} role="img" aria-label={st.word}>{st.mark}</span>
                <span className="wf-a-l" title={a.description}>{a.description || a.id}</span>
                {a.model && <span className="wf-a-m">{shortModel(a.model)}</span>}
                <span className="wf-a-k">{ktok(a.tokens)} tok</span>
                <span className="wf-a-d">{dur(Math.max(0, t))}</span>
                {a.status === 'running' && a.last && <span className="wf-a-last" title={a.last.target ?? a.last.tool}>{toolName(a.last.tool)}{a.last.ts ? ` · ${agoShort(Math.max(0, now - a.last.ts))}` : ''}</span>}
              </>;
              return <li key={a.id}>{onOpenAgent ? <button type="button" className="wf-a" onClick={() => onOpenAgent(a.id)} title={`Open ${a.description || a.id}`}>{line}</button> : <div className="wf-a">{line}</div>}</li>;
            })}
          </ul>}
        </li>;
      })}
    </ol>
  </section>;
}

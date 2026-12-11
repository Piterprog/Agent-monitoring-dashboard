import { Fragment, useState } from 'react';
import { fmtWhen, ktok, shortPath, usd } from '../format';
import { csvCell, download } from '../download';
import { sharePct } from '../screens/Usage';
import { BACKGROUND_KEY } from '@av/shared';

export type TaskKind = 'ticket' | 'branch' | 'main' | 'project';
export interface TaskSession { id: string; name: string; startedAt?: number; branch?: string; project: string; costUsd: number; tokens: number; lastActive: number }
export interface TaskRow { key: string; kind: TaskKind; label: string; project?: string; costUsd: number; tokens: number; lastActive: number; sessions: TaskSession[] }
export type TaskWindow = 'today' | 'd7' | 'd30';
export type ByTask = Record<TaskWindow, TaskRow[]>;

const TOP = 10;
const KIND: Record<TaskKind, string> = { ticket: 'ticket', branch: 'branch', main: 'main line', project: 'folder' };
const KIND_TIP: Record<TaskKind, string> = {
  ticket: 'A ticket id (like ABC-123) found in the session name or its git branch',
  branch: 'The git branch the sessions ran on (no ticket id in the name or branch)',
  main: 'Sessions on main / master / develop of this project',
  project: 'No ticket and no git branch: the project folder',
};
const place = (p: string) => (p.startsWith('/') ? shortPath(p) : p);
const title = (t: TaskRow) => (t.kind === 'project' ? place(t.label) : t.label);

/** One line per task: the same numbers the table shows (last activity as an ISO time). */
export function taskCsv(rows: TaskRow[]): string {
  return 'task,kind,project,cost_usd,new_tokens,sessions,last_active\n'
    + rows.map(t => [t.label, t.kind, t.project ?? '', t.costUsd.toFixed(4), t.tokens, t.sessions.length, new Date(t.lastActive).toISOString()].map(csvCell).join(',')).join('\n');
}

/**
 * Usage → By task: spend grouped by what the sessions worked on (ticket id, else branch, else project folder),
 * for the same windows as the tiles. A row opens to its sessions (a dashboard chat branch is part of its conversation).
 * showCost false (a plan, $ hidden): the $ column becomes the share of usage — the same cost-weighted share, never as $.
 */
export function TaskCost({ byTask, span, onOpenSession, showCost = true }: { byTask: ByTask; span: number; onOpenSession?: (id: string) => void; showCost?: boolean }) {
  const wins: [TaskWindow, string][] = [['today', 'Today'], ...(span > 7 ? [['d7', '7 days'] as [TaskWindow, string]] : []), ...(span > 1 ? [['d30', `${span} days`] as [TaskWindow, string]] : [])];
  const [win, setWin] = useState<TaskWindow>(span > 1 ? 'd30' : 'today');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const rows = byTask[win] ?? [];
  const shown = all ? rows : rows.slice(0, TOP);
  const total = rows.reduce((a, t) => a + t.costUsd, 0) || 1;
  // a real but small share says <1%, never 0% (as everywhere in Usage)
  const pct = (c: number) => sharePct(c, total);
  const money = (c: number) => (showCost ? usd(c) : pct(c));
  const toggle = (k: string) => setOpen(o => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="taskcost">
      <div className="tk-bar">
        {wins.length > 1 && <div className="seg" role="group" aria-label="Window">{wins.map(([k, l]) => <button key={k} className={win === k ? 'on' : ''} aria-pressed={win === k} onClick={() => { setWin(k); setAll(false); }}>{l}</button>)}</div>}
        <button className="btn tk-csv" disabled={!rows.length} onClick={() => download(`agents-view-tasks-${win === 'd30' ? `${span}d` : win}.csv`, taskCsv(rows), 'text/csv')}>⬇ CSV</button>
      </div>
      {!rows.length ? <div className="sub tk-empty">No usage in this window.</div> : (
        <table className="tk">
          <thead><tr><th scope="col">Task</th>{showCost ? <th scope="col" className="num">$</th> : <th scope="col" className="num" title="Share of usage in this window: each task's part of the API-equivalent cost">Share</th>}<th scope="col" className="num" title="input + output + cache writes">New tokens</th><th scope="col" className="num">Sessions</th><th scope="col" className="num">Last active</th></tr></thead>
          <tbody>{shown.map(t => {
            const on = open.has(t.key);
            return <Fragment key={t.key}>
              <tr className={`tk-row ${on ? 'open' : ''}`}>
                <td className="tk-name"><div className="tk-nm">
                  <button className="tk-t" aria-expanded={on} onClick={() => toggle(t.key)} title={t.kind === 'project' ? t.label : undefined}><span className="tk-car" aria-hidden="true">{on ? '▾' : '▸'}</span><span className="tk-l">{title(t)}</span></button>
                  <span className={`tk-kind ${t.kind}`} title={KIND_TIP[t.kind]}>{KIND[t.kind]}</span>
                  {t.project && t.kind !== 'project' && <span className="tk-proj" title={t.project}>{place(t.project)}</span>}
                </div><span className="tk-share" aria-hidden="true" title={`${Math.round((t.costUsd / total) * 100)}% of this window`}><i style={{ width: `${(t.costUsd / total) * 100}%` }} /></span></td>
                <td className="num mono">{money(t.costUsd)}</td><td className="num mono">{ktok(t.tokens)}</td><td className="num mono">{t.sessions.length}</td><td className="num mono" title={new Date(t.lastActive).toLocaleString()}>{fmtWhen(t.lastActive)}</td>
              </tr>
              {on && t.sessions.map(s => <tr key={s.id} className="tk-sess">
                <td className="tk-name"><div className="tk-nm">{onOpenSession && s.id !== BACKGROUND_KEY ? <button className="linkbtn tk-sn" title="Open this session" onClick={() => onOpenSession(s.id)}>{s.name}</button> : <span className="tk-sn">{s.name}</span>}
                  <span className="tk-proj" title={s.project}>{place(s.project)}{s.branch ? ` · ${s.branch}` : ''}</span></div></td>
                <td className="num mono">{money(s.costUsd)}</td><td className="num mono">{ktok(s.tokens)}</td><td /><td className="num mono">{fmtWhen(s.lastActive)}</td>
              </tr>)}
            </Fragment>;
          })}</tbody>
        </table>)}
      {rows.length > TOP && <button className="linkbtn tk-more" onClick={() => setAll(a => !a)}>{all ? `Show top ${TOP}` : `Show ${rows.length - TOP} more`}</button>}
    </div>
  );
}

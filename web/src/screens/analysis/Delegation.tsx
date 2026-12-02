import { useState } from 'react';
import type { DelegationReport, DelegationRow } from '@av/shared';
import { prettyMcp } from '../../components/ToolChips';
import { ChartCard, Empty, Seg, dur, pctShare, useTips } from './kit';

type Group = 'agents' | 'skills' | 'mcp';
type Measure = 'share' | 'runs' | 'activeMs';
const GROUPS: { v: Group; label: string }[] = [{ v: 'agents', label: 'Sub-agents' }, { v: 'skills', label: 'Skills' }, { v: 'mcp', label: 'MCP servers' }];
const MEASURES: { v: Measure; label: string }[] = [{ v: 'share', label: 'Share of usage' }, { v: 'runs', label: 'Runs' }, { v: 'activeMs', label: 'Active time' }];
const HOW: Record<Group, string> = {
  agents: 'Sub-agents by type: runs started in the period, time from start to finish, and their own requests as a share of usage (weighted by API prices).',
  skills: 'Skills: times invoked, and the active time and share of usage of the turns (your prompt until the next) that used them — a turn using two skills counts for both.',
  mcp: 'MCP servers: tool calls, time spent waiting on their answers, and the share of usage of the turns that used them — a turn using two servers counts for both.',
};

const fmtOf = (m: Measure) => (m === 'share' ? pctShare : m === 'runs' ? (v: number) => v.toLocaleString() : dur);
const nameOf = (g: Group, r: DelegationRow) => (g === 'mcp' ? prettyMcp(r.name) : r.name);

export function DelegationCard({ r, busy, span = 6 }: { r: DelegationReport | null; busy?: boolean; span?: number }) {
  const [group, setGroup] = useState<Group>('agents');
  const [measure, setMeasure] = useState<Measure>('share');
  const { box, mark, onKeyDown, layer } = useTips();
  const rows = [...(r?.[group] ?? [])].sort((a, b) => b[measure] - a[measure] || a.name.localeCompare(b.name)).slice(0, 12);
  // a share is drawn against the whole (100%); runs and time against the largest row
  const max = measure === 'share' ? 1 : Math.max(1e-9, ...rows.map(x => x[measure]));
  const fmt = fmtOf(measure);
  return (
    <ChartCard id="delegation" periodBound span={span} busy={busy} question="Which agents, skills and MCP servers actually do the work?" how={HOW[group]}
      tools={<Seg label="Group" value={group} options={GROUPS} onChange={setGroup} />}>
      <div className="dtools"><Seg label="Bar shows" value={measure} options={MEASURES} onChange={setMeasure} /></div>
      {!r ? <Empty>Loading…</Empty> : !rows.length ? <Empty>No {GROUPS.find(g => g.v === group)!.label.toLowerCase()} used in this period.</Empty> : (
        <div ref={box} className="tipbox" onKeyDown={onKeyDown}>
          <div className="drow dhead" aria-hidden="true"><span /><span /><span>runs</span><span>time</span><span>usage</span></div>
          {rows.map(x => {
            const n = nameOf(group, x);
            return (
              <div key={x.name} className="drow">
                <span className="t" title={x.name}>{n}</span>
                <div className="b" {...mark({ value: fmt(x[measure]), label: n, extra: [`${x.runs.toLocaleString()} run${x.runs === 1 ? '' : 's'}`, `${dur(x.activeMs)} active`, `${pctShare(x.share)} of usage`] })}><div style={{ width: `${(x[measure] / max) * 100}%` }} /></div>
                <span className="v mono">{x.runs.toLocaleString()}</span>
                <span className="v mono">{dur(x.activeMs)}</span>
                <span className="v mono">{pctShare(x.share)}</span>
              </div>
            );
          })}
          {layer}
        </div>
      )}
    </ChartCard>
  );
}
